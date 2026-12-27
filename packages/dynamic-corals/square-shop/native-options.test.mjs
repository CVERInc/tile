import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// A native product sold in options (sizes): the answer carries `options`, the buyer picks a value by
// opening the same page with `?option=<sku>`, and the page then sells exactly that value through the
// checkout a product without options has. Until a value is picked nothing on the page can sell.

const here = path.dirname(fileURLToPath(import.meta.url));
const emitter = path.join(here, 'emit-shop-function.mjs');
const temp = mkdtempSync(path.join(os.tmpdir(), 'native-options-'));
const contract = path.join(temp, 'site-api-transport.contract.json');
writeFileSync(contract, JSON.stringify({
  bindingName: 'RSP',
  checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
  forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }, { match: 'exact', value: '/checkout/success', methods: ['GET'] }],
  verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
  onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));

const shell = (lang) => `<!doctype html><html lang="${lang}"><head><title>Donor</title></head><body><main>GRID</main></body></html>`;
const EN = shell('en');
const LANGUAGES = [
  ['en', 'Choose options', 'Buy now', 'Sold out'],
  ['ja', 'オプションを選択', '今すぐ購入', '売り切れ'],
  ['zh-Hant-TW', '選擇規格', '立即購買', '已售完'],
  ['zh-Hans', '选择规格', '立即购买', '已售罄'],
  ['ko', '옵션 선택', '바로 구매', '품절'],
];

const stock = (sku, unit_price, extra = {}) => ({ sku, product_id: 'reef-tee', variant_id: sku.split(':')[1] || null, currency: 'TWD', unit_price, tracked: true, available: 5, reserved: 0, status: 'IN_STOCK', ...extra });
const OUT = { available: 0, status: 'OUT_OF_STOCK' };
const S = 'reef-tee:v1';
const M = 'reef-tee:v2';
const L = 'reef-tee:v3';
const COPY = { name: 'Reef Tee', description_html: '<p>Soft cotton.</p>', image_ref: '/tee.jpg', media: [{ url: '/tee.jpg' }], requires_shipping: true };
// S and L can be bought, M is sold out; L costs more and is not counted.
const values = (extra = {}) => [
  { label: 'S', commerce: stock(S, 68000, extra) },
  { label: 'M', commerce: stock(M, 68000, { ...extra, ...OUT }) },
  { label: 'L', commerce: stock(L, 78000, { ...extra, tracked: false, available: 0 }) },
];
// The product's own `commerce` is what a page that does not know options reads: never for sale.
const sized = (list = values(), copy = {}, name = 'Size') => ({
  slug: 'reef-tee',
  copy: { ...COPY, ...copy },
  commerce: stock('reef-tee', Math.min(...list.map((v) => v.commerce.unit_price)), { available: 0, status: list.every((v) => v.commerce.status === 'OUT_OF_STOCK') ? 'OUT_OF_STOCK' : 'CHOOSE_OPTION' }),
  options: { name, values: list },
});
const sticker = { slug: 'sticker', copy: { name: 'Sticker', description_html: '', media: [], requires_shipping: false }, commerce: { ...stock('sticker', 5000), product_id: 'sticker' } };

let emitted = null;
async function render(pathname, answer, page = EN) {
  if (!emitted) {
    const out = path.join(temp, 'worker.mjs');
    execFileSync('node', [emitter, '--api-contract', contract, '--site-id', 'site-tee', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }]), '--api', 'https://api.example', '--out', out], { stdio: 'pipe' });
    emitted = await import(pathToFileURL(out).href);
  }
  const asked = [];
  const response = await emitted.default.fetch(new Request(`https://site.example${pathname}`), {
    ASSETS: { fetch: async () => new Response(page) },
    RSP: { fetch: async (request) => { asked.push(new URL(request.url).search); return Response.json({ ok: true, source: 'native', ...answer }); } },
  });
  assert.equal(response.status, 200);
  assert.ok(asked.every((query) => !query.includes('option')), 'the pick stays on the page; the catalogue read is not told');
  return response.text();
}
const product = (item, option, extra = {}, page) => render(`/shop/reef-tee${option === undefined ? '' : `?option=${encodeURIComponent(option)}`}`, { item, ...extra }, page);
const mainOf = (html) => html.match(/<main>\n([\s\S]*)\n<\/main>/)[1];
const headOf = (html) => html.match(/<head>([\s\S]*)<\/head>/)[1];
const PICKER = /<div role="group"[^>]*data-native-options[\s\S]*?<\/ul><\/div>/;
const RETURN_SCRIPT = /<script>\(function nativeOptionReturnClient[\s\S]*?<\/script>/;
const scripts = (html) => [...html.matchAll(/<script>[\s\S]*?<\/script>/g)].map((m) => m[0]);
// The card checkout of a picked value reads the cart on every press, not only before an email or address was asked for.
const everyPress = (html) => html.replace('try{if(!W.has(button)){const cart=', 'try{{const cart=');
const visible = (html) => html.replace(/<script>[\s\S]*?<\/script>/g, '');
const plain = (text) => text.replace(/\u00a0/g, ' ');

// ─── a picked value ──────────────────────────────────────────────────────────

test('the page of a picked value is the page of a product that is only that value, plus the row of values', async () => {
  const cases = {
    'ships, in-page ECPay checkout': [{}, {}, {}],
    'card checkout only': [{ checkout_rail: 'stripe' }, {}, {}],
    'a choice of two payment methods': [{ checkout_rails: ['stripe', 'ecpay'] }, {}, {}],
    'nothing to ship': [{ checkout_rail: 'square' }, { requires_shipping: false }, {}],
    'with a coupon field': [{ checkout_rails: ['ecpay', 'stripe'] }, {}, { coupon_entry: true }],
    'a preview in test mode': [{}, {}, { preview_checkout: 'test' }],
    'a preview that would charge': [{}, {}, { preview_checkout: 'live_refused' }],
    'a currency no payment method takes': [{ rail_refused: 'currency' }, {}, {}],
  };
  for (const [name, [commerce, copy, extra]] of Object.entries(cases)) {
    for (const value of values(commerce)) {
      const picked = mainOf(await product(sized(values(commerce), copy), value.commerce.sku, extra));
      const alone = mainOf(await product({ slug: 'reef-tee', copy: { ...COPY, ...copy, name: `Reef Tee — ${value.label}` }, commerce: value.commerce }, undefined, extra));
      assert.match(picked, PICKER);
      assert.match(picked, RETURN_SCRIPT);
      assert.equal(picked.replace(PICKER, '').replace(RETURN_SCRIPT, ''), everyPress(alone), `${name}: ${value.label}`);
    }
  }
});

test('each value sells its own SKU at its own price, in the card checkout, the ECPay checkout and the member price', async () => {
  for (const [sku, label, minor, shown] of [[S, 'S', 68000, '680.00'], [L, 'L', 78000, '780.00']]) {
    const ecpay = await product(sized(), sku);
    assert.ok(ecpay.includes(`data-native-ecpay-sku="${sku}"`));
    assert.ok(ecpay.includes(`"sku":"${sku}","name":"Reef Tee — ${label}","price":${minor}`), 'the ECPay form names product and value and charges its price');
    assert.ok(ecpay.includes(`"items":[{"s":"${sku}","m":${minor},`), 'the member price is asked for this value');
    const card = await product(sized(values({ checkout_rail: 'stripe' })), sku);
    assert.ok(card.includes(`data-native-sku="${sku}" data-native-rail="stripe">Buy now</button>`));
    for (const html of [ecpay, card]) {
      assert.match(html, new RegExp(`<h1>Reef Tee — ${label}</h1>`), 'name and value stay on the page while the ECPay form is open');
      assert.match(plain(visible(html)), new RegExp(`<p[^>]*>[^<]*${shown.replace('.', '\\.')}</p>`));
    }
  }
});

test('opening the ECPay form folds the row of values with the picture, not the name', async () => {
  const html = await product(sized(), S);
  assert.match(html, /data-native-options data-native-ecpay-collapse>/);
  assert.match(html, /<h1>Reef Tee — S<\/h1>/);
});

test('a sold-out value can be looked at and not bought', async () => {
  const html = await product(sized(), M);
  assert.match(html, /<h1>Reef Tee — M<\/h1>/);
  assert.match(html, /<button type="button" class="dc-native-buy" disabled>Sold out<\/button>/);
  assert.doesNotMatch(visible(html), /data-native-(?:ecpay-)?sku=/);
});

// ─── the cart holds the value the page shows ────────────────────────────────

// A just-enough tree for the fields the checkout script puts above the button.
function el(tag, attrs = {}) {
  const has = (n, sel) => { const m = sel.match(/^\[([a-z-]+)\](:checked)?$/); return !!m && m[1] in n.attrs && (!m[2] || n.checked === true); };
  return {
    tag, attrs: { ...attrs }, children: [], parentElement: null, value: '', disabled: false, textContent: '',
    setAttribute(n, v) { this.attrs[n] = String(v); },
    removeAttribute(n) { delete this.attrs[n]; },
    getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; },
    appendChild(c) { return this.insertBefore(c, null); },
    insertBefore(c, ref) {
      if (c.parentElement) c.parentElement.removeChild(c);
      c.parentElement = this;
      this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, c);
      return c;
    },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentElement = null; return c; },
    addEventListener() {},
    focus() {},
    closest(sel) { for (let n = this; n; n = n.parentElement) if (has(n, sel)) return n; return null; },
    querySelectorAll(sel) { return this.children.flatMap((c) => [...(has(c, sel) ? [c] : []), ...c.querySelectorAll(sel)]); },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
  };
}

// The page of a picked value in front of a cart that keeps one value of a product: adding one takes the
// others out. Checkout asks for what `ask` names and orders what the cart then holds.
const COSTS = { [S]: 68000, [M]: 68000, [L]: 78000, sticker: 5000 };
function buying(html, sku, ask, { coupon = false } = {}) {
  const script = scripts(html).map((s) => s.replace(/^<script>|<\/script>$/g, '')).find((s) => s.startsWith('(function(){const C='));
  const root = el('div');
  if (coupon) root.appendChild(el('input', { 'data-native-coupon-field': '' })).value = 'REEF';
  const button = root.appendChild(el('button', { 'data-native-sku': sku }));
  const status = root.appendChild(el('p', { 'data-native-status': '' }));
  let click;
  const document = { documentElement: { lang: 'en' }, createElement: (tag) => el(tag), addEventListener(t, h) { if (t === 'click') click = h; } };
  button.ownerDocument = document;
  const ui = {
    cart: [], calls: [], orders: [], status,
    add(one) { ui.cart = [...ui.cart.filter((l) => l.sku.split(':')[0] !== one.split(':')[0]), { sku: one, qty: 1 }]; },
    async press() { ui.calls.length = 0; await click({ target: button }); return ui.calls.join(', '); },
    fill() {
      if (ask === 'customer_email') root.querySelector('[data-native-email-field]').value = 'buyer@example.com';
      else for (const field of root.querySelectorAll('[data-native-address-field]')) field.value = 'Reef';
    },
  };
  const answer = (body, code = 200) => Response.json(body, { status: code });
  new Function('document', 'fetch', 'window', script)(document, async (url, init = {}) => {
    ui.calls.push(`${init.method} ${url}`);
    const body = init.body ? JSON.parse(init.body) : {};
    if (url === '/api/cart/items') ui.add(body.sku);
    if (url === '/api/cart/coupon') return answer({});
    if (url !== '/api/checkout') return answer({ lines: ui.cart, currency: 'TWD', shipping_fee: 6000, estimated_total: ui.cart.reduce((sum, l) => sum + COSTS[l.sku] * l.qty, 6000) });
    if (!body[ask]) return answer({ error: `${ask}_required` }, 422);
    ui.orders.push(ui.cart.map((l) => l.sku));
    return answer({ redirect_url: 'https://pay.example/session' });
  }, { location: { assign() {} } });
  return ui;
}
const ASKS = {
  'the address': ['shipping_address', { checkout_rail: 'square' }, {}],
  'the address, on a page with two payment methods': ['shipping_address', { checkout_rails: ['square', 'ecpay'] }, {}],
  'the email': ['customer_email', { checkout_rail: 'ecpay' }, { requires_shipping: false }],
};
const allInStock = (commerce) => [['S', S], ['M', M], ['L', L]].map(([label, sku]) => ({ label, commerce: stock(sku, COSTS[sku], commerce) }));

for (const [asked, [ask, commerce, copy]] of Object.entries(ASKS)) {
  for (const [kind, other] of [['at the same price', M], ['that costs more', L]]) {
    test(`after ${asked} was asked for, a cart that meanwhile holds another value ${kind} is put right: the order is the value shown`, async () => {
      const ui = buying(await product(sized(allInStock(commerce), copy), S), S, ask);
      assert.equal(await ui.press(), `GET /api/cart, POST /api/cart/items, POST /api/checkout${ask === 'shipping_address' ? ', GET /api/cart' : ''}`);
      ui.fill();
      ui.add(other);
      await ui.press();
      assert.deepEqual(ui.orders, [[S]], 'the shown value, and no other');
      assert.equal(ui.status.textContent, '', 'the total is the one already shown, so nothing is asked again');
    });
  }

  test(`after ${asked} was asked for, a cart that still holds the shown value gets nothing added`, async () => {
    const ui = buying(await product(sized(allInStock(commerce), copy), S), S, ask);
    await ui.press();
    ui.fill();
    assert.doesNotMatch(await ui.press(), /cart\/items/);
    assert.deepEqual(ui.cart, [{ sku: S, qty: 1 }]);
    assert.deepEqual(ui.orders, [[S]]);
  });
}

test('the cart is put right first, then the coupon, then the total is compared; a changed one is shown before the payment', async () => {
  const ui = buying(await product(sized(allInStock({ checkout_rail: 'square' })), S, { coupon_entry: true }), S, 'shipping_address', { coupon: true });
  await ui.press();
  ui.fill();
  ui.add(L);
  ui.add('sticker');
  assert.equal(await ui.press(), 'GET /api/cart, POST /api/cart/items, POST /api/cart/coupon, GET /api/cart');
  assert.equal(ui.status.textContent, 'The total has changed. Check it, then press again.');
  assert.deepEqual(ui.orders, []);
  assert.equal(await ui.press(), 'GET /api/cart, POST /api/cart/coupon, GET /api/cart, POST /api/checkout');
  assert.deepEqual(ui.orders, [['sticker', S]]);
});

// ─── no pick ─────────────────────────────────────────────────────────────────

test('without a pick, or with one the product does not list, there is a price range and no way to buy', async () => {
  const list = values({ checkout_rails: ['stripe', 'ecpay'] });
  const plainPage = await product(sized(list), undefined, { coupon_entry: true });
  for (const option of ['', 'reef-tee', 'reef-tee:removed', 'S', '__proto__', `${S} `, S.toUpperCase()]) {
    assert.equal(await product(sized(list), option, { coupon_entry: true }), plainPage, `?option=${option}`);
  }
  assert.match(plain(plainPage), /<p class="st-native-price">NT\$680\.00~NT\$780\.00<\/p>|<p class="st-native-price">[^<]*680\.00~[^<]*780\.00<\/p>/);
  assert.match(plainPage, /<button type="button" class="dc-native-buy" disabled>Buy now<\/button><p data-native-status role="status" class="st-runtime-status">Choose options<\/p>/);
  assert.doesNotMatch(plainPage, /aria-current/);
  assert.equal(scripts(plainPage).length, 1, 'the store-map return is the only script');
  assert.match(scripts(plainPage)[0], /^<script>\(function nativeOptionReturnClient/);
  assert.doesNotMatch(plainPage, /fetch\(|\/api\/|data-native-(?:ecpay-)?sku|data-native-rail|data-native-coupon|data-native-ecpay-checkout/);
});

test('one price is printed when every value costs the same', async () => {
  const html = await product(sized([{ label: 'S', commerce: stock(S, 68000) }, { label: 'L', commerce: stock(L, 68000) }]));
  assert.match(plain(html), /<p class="st-native-price">[^<~]*680\.00<\/p>/);
});

test('with every value sold out the button says so', async () => {
  const html = await product(sized(values(OUT)));
  assert.match(html, /<button type="button" class="dc-native-buy" disabled>Sold out<\/button><p data-native-status role="status" class="st-runtime-status"><\/p>/);
  assert.doesNotMatch(html, /\?option=/);
});

test('a preview that would charge, and a currency nothing takes, say why before a value is picked', async () => {
  const refused = await product(sized(), undefined, { preview_checkout: 'live_refused' });
  assert.match(refused, /class="dc-native-buy" disabled>Buy now<\/button><p data-native-status role="status" class="st-runtime-status" data-ejecta-status-tone="error">[^<]+<\/p>/);
  const currency = await product(sized(values({ rail_refused: 'currency' })));
  assert.match(currency, /class="dc-native-buy" disabled>Buy now<\/button><p data-native-status role="status" class="st-runtime-status" data-ejecta-status-tone="error">[^<]+<\/p>/);
  assert.notEqual(refused, currency);
});

// ─── the row of values ───────────────────────────────────────────────────────

test('the row is a named group of links in the stored order; the picked one is marked and a sold-out one is words', async () => {
  const html = await product(sized(), L);
  const picker = html.match(PICKER)[0];
  assert.match(picker, /^<div role="group" aria-labelledby="dc-native-options-name" [^>]*><p id="dc-native-options-name">Size<\/p><ul>/);
  assert.deepEqual([...picker.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]), [
    '<a href="/shop/reef-tee?option=reef-tee%3Av1">S</a>',
    '<span>M <small>Sold out</small></span>',
    '<a href="/shop/reef-tee?option=reef-tee%3Av3" aria-current="true">L</a>',
  ]);
  assert.match((await product(sized(), M)).match(PICKER)[0], /<span aria-current="true">M <small>Sold out<\/small><\/span>/);
  assert.ok(html.indexOf('data-native-options') > html.indexOf('st-native-price'), 'under the price');
});

test('the words follow the language of the page, and an unnamed option takes the page\'s word', async () => {
  for (const [lang, choose, buy, soldOut] of LANGUAGES) {
    const html = await product(sized(), undefined, {}, shell(lang));
    assert.ok(html.includes(`disabled>${buy}</button><p data-native-status role="status" class="st-runtime-status">${choose}</p>`), lang);
    assert.ok(html.includes(`M <small>${soldOut}</small>`), lang);
  }
  assert.match(await product(sized(values(), {}, ''), undefined, {}, shell('zh-Hant-TW')), /<p id="dc-native-options-name">規格<\/p>/);
});

test('names, labels, SKUs and the query are text, wherever they come from', async () => {
  const bad = '"><img src=x onerror=alert(1)></script><script>alert(2)</script>';
  const item = sized([{ label: bad, commerce: stock(`a"b</script>&c`, 68000) }, { label: 'L', commerce: stock(L, 78000) }], {}, bad);
  for (const html of [await product(item), await product(item, 'a"b</script>&c'), await product(item, bad)]) {
    assert.doesNotMatch(html, /<img src=x|<script>alert/);
    assert.equal(scripts(html).length, (html.match(/<script>/g) || []).length);
    assert.equal(scripts(html).length, (html.match(/<\/script>/g) || []).length, 'no text ends a script early');
    assert.ok(html.includes('?option=a%22b%3C%2Fscript%3E%26c"'));
  }
  assert.equal(await product(sized(), bad), await product(sized()), 'an unlisted query value is nowhere on the page');
});

test('title, share tags and canonical address are the product\'s own, picked or not', async () => {
  const head = headOf(await product(sized()));
  assert.match(head, /<link rel="canonical" href="https:\/\/site\.example\/shop\/reef-tee">/);
  assert.match(head, /<title>Reef Tee/);
  assert.equal(headOf(await product(sized(), L)), head);
});

// ─── the listing ─────────────────────────────────────────────────────────────

test('a card with options shows the price range and leads to the page; the card beside it is unchanged', async () => {
  const both = await render('/shop', { items: [sized(), sticker] });
  const cards = visible(both).match(/<article[\s\S]*?<\/article>/g);
  assert.equal(cards.length, 2);
  assert.match(plain(cards[0]), /<p>[^<]*680\.00~[^<]*780\.00<\/p><\/a><a class="dc-native-buy" href="\/shop\/reef-tee" aria-label="Choose options: Reef Tee">Choose options<\/a><\/article>$/);
  assert.doesNotMatch(cards[0], /<button|data-native-/);
  const alone = await render('/shop', { items: [sticker] });
  assert.equal(cards[1], visible(alone).match(/<article[\s\S]*?<\/article>/)[0]);
  assert.ok(both.includes('"items":[null,{"s":"sticker",'), 'the member price is asked for the other card only');
});

test('a listing whose only products have options starts no checkout and asks no member price', async () => {
  const html = await render('/shop', { items: [sized(values({ checkout_rails: ['stripe', 'ecpay'] }))] });
  assert.doesNotMatch(visible(html), /data-native-/);
  assert.doesNotMatch(html, /nativeMemberPriceClient|nativeAddressClient/);
});

test('a card with every value sold out ends in the sold-out button, in the page\'s language', async () => {
  for (const [lang, choose, , soldOut] of LANGUAGES) {
    assert.ok((await render('/shop', { items: [sized(values(OUT))] }, shell(lang))).includes(`</a><button type="button" class="dc-native-buy" disabled>${soldOut}</button></article>`), lang);
    assert.ok((await render('/shop', { items: [sized()] }, shell(lang))).includes(`>${choose}</a></article>`), lang);
  }
});

// ─── a product without options ───────────────────────────────────────────────

test('a product without options gets none of this, whatever the query says', async () => {
  const item = { slug: 'reef-tee', copy: COPY, commerce: stock('reef-tee', 68000) };
  const html = await product(item);
  assert.doesNotMatch(html, /data-native-options|nativeOptionReturnClient|dc-native-options-name/);
  assert.equal(await product(item, 'reef-tee'), html);
  // The product's own record alone, as a page that does not read `options` sees it.
  const { options, ...record } = sized();
  assert.match(await product(record), /<button type="button" class="dc-native-buy" disabled>/);
  assert.doesNotMatch(await product(record), /data-native-(?:ecpay-)?sku="/);
});

// ─── back from the store map ─────────────────────────────────────────────────

// One tab: its sessionStorage stays while pages come and go.
function tab(store = {}, { broken = '' } = {}) {
  const sessionStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { if (broken === 'full') throw new Error('full'); store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
  return {
    store,
    async open(url, item) {
      const at = new URL(url, 'https://site.example');
      const html = await render(at.pathname + at.search, { item });
      const script = html.match(RETURN_SCRIPT)[0].replace(/^<script>|<\/script>$/g, '');
      const went = [];
      const listeners = {};
      const window = { addEventListener: (type, fn) => { listeners[type] = fn; } };
      Object.defineProperty(window, 'sessionStorage', { get() { if (broken === 'blocked') throw new Error('blocked'); return sessionStorage; } });
      new Function('window', 'location', script)(window, { pathname: at.pathname, href: at.href, replace: (to) => went.push(to) });
      return { went, show: () => listeners.pageshow && listeners.pageshow() };
    },
  };
}
const pickOf = (sku) => `/shop/reef-tee?option=${encodeURIComponent(sku)}`;

test('back from the store map the page goes on to the picked value and keeps the store', async () => {
  const t = tab();
  assert.deepEqual((await t.open(pickOf(L), sized())).went, []);
  const back = await t.open('/shop/reef-tee?store_ref=st%26ore%201', sized());
  assert.equal(back.went.length, 1);
  const to = new URL(back.went[0]);
  assert.equal(to.origin + to.pathname, 'https://site.example/shop/reef-tee');
  assert.deepEqual([...to.searchParams], [['store_ref', 'st&ore 1'], ['option', L]]);
  assert.deepEqual((await t.open(to.href, sized())).went, [], 'and stays there');
});

test('the last value the tab showed is the one that comes back, a page restored by Back included', async () => {
  const t = tab();
  const small = await t.open(pickOf(S), sized());
  await t.open(pickOf(L), sized());
  small.show();
  assert.match((await t.open('/shop/reef-tee?store_ref=x', sized())).went[0], /option=reef-tee%3Av1$/);
});

test('no store, nothing kept, a value no longer listed or no storage: the buyer picks again', async () => {
  const kept = tab();
  await kept.open(pickOf(L), sized());
  assert.deepEqual((await kept.open('/shop/reef-tee', sized())).went, [], 'an ordinary visit is not moved');
  assert.deepEqual((await kept.open('/shop/reef-tee?store_ref=x', sized(values().slice(0, 2)))).went, [], 'the value was taken off the list');
  assert.deepEqual((await tab().open('/shop/reef-tee?store_ref=x', sized())).went, []);
  for (const broken of ['blocked', 'full']) {
    const t = tab({ 'dc-native-option:/shop/reef-tee': S }, { broken });
    await t.open(pickOf(L), sized());
    assert.deepEqual((await t.open('/shop/reef-tee?store_ref=x', sized())).went, [], `${broken} storage never brings back another value`);
  }
});
