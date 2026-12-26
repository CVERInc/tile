import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The member price on the in-page ECPay sheet: one quote with `member_price: true` as the sheet opens and
// on every change of the coupon field, the discounted figures while a discount is held, and
// `quoted_total_minor` on the checkout, the total the sheet shows. The stand-in backend below prices the
// quote and the checkout by the same rule and refuses a total that is not its own, so a test can compare
// what the sheet showed with what was charged.

const here = path.dirname(fileURLToPath(import.meta.url));
const emitter = path.join(here, 'emit-shop-function.mjs');
const temp = mkdtempSync(path.join(os.tmpdir(), 'native-ecpay-member-price-'));
const contract = path.join(temp, 'site-api-transport.contract.json');
writeFileSync(contract, JSON.stringify({
  bindingName: 'RSP',
  checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
  forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }, { match: 'exact', value: '/checkout/success', methods: ['GET'] }],
  verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
  onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));

const SHELLS = {
  'zh-TW': '<!doctype html><html lang="zh-Hant-TW"><head><title>Donor</title></head><body><main>GRID</main></body></html>',
  'en-US': '<!doctype html><html lang="en"><head><title>Donor</title></head><body><main>GRID</main></body></html>',
  'ja-JP': '<!doctype html><html lang="ja-JP"><head><title>Donor</title></head><body><main>GRID</main></body></html>',
  'zh-CN': '<!doctype html><html lang="zh-Hans"><head><title>Donor</title></head><body><main>GRID</main></body></html>',
};
const bowl = {
  slug: 'tea-bowl',
  copy: { name: 'Tea bowl', description_html: '<p>Hand thrown.</p>', image_ref: '/bowl.jpg', media: [{ url: '/bowl.jpg' }], requires_shipping: true },
  commerce: { sku: 'bowl-sku', product_id: 'p1', variant_id: 'v1', currency: 'TWD', unit_price: 120000, tracked: true, available: 3, reserved: 0, status: 'IN_STOCK' },
};
let emitted = null;
async function worker() {
  if (emitted) return emitted;
  const out = path.join(temp, 'worker.mjs');
  execFileSync('node', [emitter, '--api-contract', contract, '--site-id', 'site-tea', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }]), '--api', 'https://api.example', '--out', out], { stdio: 'pipe' });
  emitted = await import(`${pathToFileURL(out).href}?${Date.now()}`);
  return emitted;
}
async function productHtml(extra = {}, shell = SHELLS['zh-TW']) {
  const mod = await worker();
  const response = await mod.default.fetch(new Request(`https://site.example/shop/${bowl.slug}`), {
    ASSETS: { fetch: async () => new Response(shell) },
    RSP: { fetch: async () => Response.json({ ok: true, source: 'native', item: bowl, ...extra }) },
  });
  assert.equal(response.status, 200);
  return response.text();
}
function ecpayScript(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const found = scripts.find((s) => s.startsWith('(function nativeEcpayCheckoutClient('));
  assert.ok(found, 'the ECPay checkout script is on the page');
  return found;
}

// The same just-enough browser as native-ecpay-coupon.test.mjs. `active` is the field that has the focus.
function browser(html, respond, { href = 'https://site.example/shop/tea-bowl', session = {} } = {}) {
  const calls = [];
  const forms = [];
  const store = { ...session };
  const sessionStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const listen = () => ({ listeners: {}, addEventListener(t, h) { this.listeners[t] = h; } });
  const attrs = { 'data-native-ecpay-sku': 'bowl-sku' };
  const button = Object.assign(listen(), {
    disabled: false, hidden: false, textContent: '立即購買', parentElement: { querySelector: () => null },
    getAttribute: (n) => (n in attrs ? attrs[n] : null), setAttribute: (n, v) => { attrs[n] = String(v); }, removeAttribute: (n) => { delete attrs[n]; }, click() {},
  });
  const draws = [];
  let markup = '';
  const field = (k, value) => ({ key: k, value, getAttribute: (n) => (n === 'data-ecpay-field' ? k : null), focus() { document.activeElement = this; } });
  // The object with the accessor is the target: Object.assign copies a source's accessor as a plain value.
  const panel = Object.assign({
    hidden: true,
    get innerHTML() { return markup; },
    // Replacing the markup drops the focused field, as in a browser.
    set innerHTML(h) { markup = h; draws.push(h); document.activeElement = null; },
    querySelector: (sel) => { const m = sel.match(/^\[data-ecpay-field="([^"]+)"\]$/); const v = m && markup.match(new RegExp(`data-ecpay-field="${m[1]}" value="([^"]*)"`)); return v ? field(m[1], v[1]) : null; },
  }, listen());
  const url = new URL(href);
  const location = { origin: url.origin, pathname: url.pathname, href: url.href, assigned: null, assign(u) { this.assigned = u; } };
  const document = {
    activeElement: null,
    querySelector: (sel) => (sel === '[data-native-ecpay-sku]' ? button : sel === '[data-native-ecpay-checkout]' ? panel : null),
    querySelectorAll: () => [],
    body: { appendChild() {}, removeChild() {} },
    createElement: () => ({ inputs: [], method: '', action: '', submit() { forms.push(this.action); }, appendChild(i) { this.inputs.push(i); }, remove() {}, setAttribute() {} }),
  };
  const window = { sessionStorage, matchMedia: () => ({ matches: true }), crypto: { randomUUID: () => '0f0e0d0c-0b0a-4908-8706-050403020100' } };
  const fetch = async (u, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: u, body });
    const answer = await respond(u, body);
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => answer.body };
  };
  new Function('document', 'window', 'fetch', 'location', 'history', ecpayScript(html))(document, window, fetch, location, { state: null, replaceState() {} });
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
  const event = (key, value) => ({ target: { type: 'text', value, getAttribute: (n) => (n === 'data-ecpay-field' ? key : null) } });
  return {
    calls, forms, store, button, panel, location, document, draws, settle, field,
    async press() { button.listeners.click(); await settle(); },
    type(key, value) { panel.listeners.input(event(key, value)); },
    coupon(value) { panel.listeners.input(event('coupon', value)); panel.listeners.change(event('coupon', value)); return settle(); },
    async choose(name, value) { panel.listeners.change({ target: { type: 'radio', name: `dc-ecpay-${name}`, value } }); await settle(); },
    submit() { panel.listeners.click({ target: { closest: (sel) => (sel === '[data-ecpay-submit]' ? {} : null) }, preventDefault() {} }); return settle(); },
  };
}

// The backend. `off` is the member discount and `codes` the discount of each known code; the larger one
// applies. `old: true` is one without member prices: it needs a code, ignores the flag and refuses the
// field. `charged` lists the total of every order it took.
const PRICE = 120000;
const CVS = { sub_type: 'UNIMARTC2C', logistics_type: 'CVS', fee_minor: 6000, free_threshold_minor: null, cod_available: true };
const HOME = { sub_type: 'TCAT', logistics_type: 'HOME', fee_minor: 6000, free_threshold_minor: null, cod_available: true };
function shop(over = {}) {
  const s = { off: 12000, codes: { SAVE20: 20000, SAVE5: 5000 }, old: false, methods: () => [CVS], quoteStatus: 0, readFails: false, quoteGate: null, readGate: null, charged: [], ...over };
  const price = (code, optedIn) => {
    if (code && !(code in s.codes)) return { status: 422, body: { error: 'x', code: 'coupon_not_found' } };
    if (!code && s.old) return { status: 422, body: { error: 'x', code: 'code_required' } };
    const discount = Math.max(code ? s.codes[code] : 0, optedIn && !s.old ? s.off : 0);
    return discount >= PRICE ? { status: 409, body: { error: 'invalid order amount' } } : { discount };
  };
  s.respond = async (u, body) => {
    if (u.startsWith('/api/v2/ecpay/logistics/delivery-options')) {
      const at = Number(new URL(u, 'https://x').searchParams.get('items_minor'));
      const fails = s.readFails;
      if (s.readGate) await s.readGate;
      return fails ? { status: 503, body: null } : { status: 200, body: { ok: true, currency: 'TWD', options: s.methods(at) } };
    }
    if (u === '/api/v2/ecpay/coupon-quote') {
      const status = s.quoteStatus;
      if (s.quoteGate) await s.quoteGate;
      if (status) return { status, body: { error: 'down' } };
      const p = price(body.coupon_code, body.member_price === true);
      if (p.status) return p;
      return { status: 200, body: { ok: true, currency: 'TWD', subtotal_minor: PRICE, discount_minor: p.discount, items_minor: PRICE - p.discount, ...(s.old ? {} : { member_price: true }) } };
    }
    if (u === '/api/v2/ecpay/checkout') {
      const opted = 'quoted_total_minor' in body;
      if (opted && s.old) return { status: 400, body: { error: 'unknown field' } };
      const p = body.coupon_code || !s.old ? price(body.coupon_code, opted) : { discount: 0 };
      if (p.status) return p;
      const items = PRICE - p.discount;
      const total = items + s.methods(items).find((o) => o.sub_type === body.logistics.sub_type).fee_minor;
      if (opted && body.quoted_total_minor !== total) return { status: 409, body: { error: 'price_changed', code: 'price_changed' } };
      s.charged.push(total);
      return { status: 200, body: { order_id: 'order-1', ...(body.payment ? { cash_on_delivery: true, state: 'awaiting_collection' } : { form_post: { action: 'https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5', fields: { A: 'b' } } }) } };
    }
    return { status: 500, body: null };
  };
  return s;
}
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return Object.assign(p, { open }); };
const session = (pay = 'card', ship = CVS.sub_type, v = {}) => ({ 'dc-native-ecpay-draft:bowl-sku': JSON.stringify({ ship, pay, inv: 'carrier_ecpay', v: { name: 'Lin', phone: '0912345678', email: 'buyer@example.com', address: 'No. 1, Example Rd.', postal: '106', ...v } }) });
// Back from the store map with every field filled: the sheet is open and can be sent.
async function ready(s, { extra = { coupon_entry: true }, shell, pay, ship, v } = {}) {
  const b = browser(await productHtml(extra, shell), s.respond, { href: 'https://site.example/shop/tea-bowl?store_ref=store-1', session: session(pay, ship, v) });
  await b.settle();
  return b;
}
const at = (b, url) => b.calls.filter((c) => c.url.startsWith(url));
const quotes = (b) => at(b, '/api/v2/ecpay/coupon-quote').map((c) => c.body);
const codes = (b) => quotes(b).map((q) => q.coupon_code || '');
const sent = (b) => at(b, '/api/v2/ecpay/checkout').map((c) => c.body);
const reads = (b) => at(b, '/api/v2/ecpay/logistics/delivery-options').map((c) => Number(new URL(c.url, 'https://x').searchParams.get('items_minor')));
const amount = (t) => Number(t.replace(/[^0-9.]/g, '')) * 100;
const totalOf = (h) => amount(h.match(/<div class="st-sum-tot"><span>[^<]*<\/span><span>([^<]*)</)[1]);
const discountOf = (h) => { const m = h.match(/<span>(?:折扣|Discount)<\/span><span>−([^<]*)</); return m ? amount(m[1]) : 0; };
const statusOf = (b) => b.panel.innerHTML.match(/data-ecpay-status[^>]*>([^<]*)</)[1];
const submitOff = (b) => / disabled/.test(b.panel.innerHTML.match(/<button[^>]*data-ecpay-submit[^>]*>/)[0]);
const kept = (b) => JSON.parse(b.store['dc-native-ecpay:tile-0f0e0d0c-0b0a-4908-8706-050403020100']);
const CHANGED = '價格剛剛有變動，請確認新的金額後再送出。';
const ERROR = '無法開始結帳，請再試一次。';
const NOT_FOUND = '找不到這個優惠碼。';

test('the sheet asks for one quote as it opens and shows, sends and is charged the member price, with or without coupon_entry', async () => {
  for (const extra of [{}, { coupon_entry: true }]) {
    const s = shop();
    const open = browser(await productHtml(extra), s.respond);
    await open.press();
    assert.deepEqual(quotes(open), [{ site_id: 'site-tea', items: [{ sku: 'bowl-sku', qty: 1 }], member_price: true }]);
    assert.equal(discountOf(open.panel.innerHTML), 12000);
    assert.equal(totalOf(open.panel.innerHTML), 114000);
    assert.deepEqual(reads(open), [120000, 108000]);

    const b = await ready(s, { extra });
    await b.submit();
    assert.equal(sent(b).length, 1);
    assert.equal(sent(b)[0].quoted_total_minor, 114000);
    assert.equal('coupon_code' in sent(b)[0], false);
    assert.deepEqual(s.charged, [114000]);
    assert.equal(b.forms.length, 1);
  }
});

test('a buyer with no member price sees and pays the full price, and the sheet is not drawn again', async () => {
  const s = shop({ off: 0 });
  const b = await ready(s);
  assert.equal(quotes(b).length, 1);
  assert.equal(b.draws.length, 1, 'nothing changed, so a buyer already typing is not interrupted');
  assert.deepEqual(reads(b), [120000], 'the listed methods were read at this amount');
  assert.equal(discountOf(b.panel.innerHTML), 0);
  await b.submit();
  assert.equal('quoted_total_minor' in sent(b)[0], false);
  assert.deepEqual(s.charged, [126000]);
});

test('with a code the larger discount shows and is charged', async () => {
  for (const [code, total] of [['SAVE20', 106000], ['SAVE5', 114000]]) {
    const s = shop();
    const b = await ready(s);
    await b.coupon(code);
    assert.deepEqual(codes(b), ['', code]);
    assert.equal(totalOf(b.panel.innerHTML), total);
    await b.submit();
    assert.equal(sent(b)[0].coupon_code, code);
    assert.equal(sent(b)[0].quoted_total_minor, total);
    assert.deepEqual(s.charged, [total]);
  }
});

test('a refused code shows its reason and the member price stays', async () => {
  const b = await ready(shop());
  await b.coupon('BAD');
  assert.deepEqual(codes(b), ['', 'BAD', '']);
  assert.match(b.panel.innerHTML, new RegExp(`id="dc-ecpay-coupon-err">${NOT_FOUND}`));
  assert.equal(totalOf(b.panel.innerHTML), 114000);
  assert.deepEqual(reads(b), [120000, 108000], 'the amount did not change');
});

test('a code refused at checkout shows its reason and the member price comes back', async () => {
  const s = shop();
  const b = await ready(s);
  await b.coupon('SAVE20');
  delete s.codes.SAVE20;
  await b.submit();
  assert.equal(sent(b).length, 1);
  assert.deepEqual(codes(b), ['', 'SAVE20', ''], 'asked once more, without the code');
  assert.match(b.panel.innerHTML, new RegExp(`id="dc-ecpay-coupon-err">${NOT_FOUND}`));
  assert.equal(totalOf(b.panel.innerHTML), 114000);
  assert.equal(submitOff(b), false);
  assert.deepEqual(s.charged, []);
});

test('a submit waits through a refused code: the second quote and the delivery read settle first', async () => {
  const s = shop({ quoteStatus: 503 });
  const b = await ready(s);
  assert.equal(totalOf(b.panel.innerHTML), 126000);
  s.quoteStatus = 0;
  const first = gate(), second = gate(), read = gate();
  s.quoteGate = first;
  b.coupon('BAD');
  await b.submit();
  assert.equal(sent(b).length, 0);
  s.quoteGate = second;
  first.open();
  await b.settle();
  assert.deepEqual(codes(b), ['', 'BAD', '']);
  assert.equal(sent(b).length, 0, 'the refusal alone does not release it');
  s.readGate = read;
  second.open();
  await b.settle();
  assert.deepEqual(reads(b), [120000, 108000]);
  assert.equal(sent(b).length, 0, 'nor the second quote alone');
  read.open();
  await b.settle();
  assert.equal(sent(b).length, 1);
  assert.equal(sent(b)[0].quoted_total_minor, 114000, 'the figures of the whole chain');
});

test('a submit also waits for a quote that replaced the one it was waiting for', async () => {
  const s = shop();
  const b = await ready(s);
  await b.coupon('SAVE20');
  const first = gate(), second = gate();
  s.quoteGate = first;
  b.coupon('SAVE5');
  await b.submit();
  s.quoteGate = second;
  b.coupon('');
  first.open();
  await b.settle();
  assert.equal(sent(b).length, 0);
  second.open();
  await b.settle();
  assert.equal(sent(b).length, 0, 'the total rose');
  assert.equal(totalOf(b.panel.innerHTML), 114000);
  assert.equal(statusOf(b), CHANGED);
});

test('price_changed asks for a new quote, shows the new figures and one sentence, and does not resend', async () => {
  for (const pay of ['card', 'cod']) {
    const s = shop();
    const b = await ready(s, { pay });
    s.off = 6000;
    await b.submit();
    assert.equal(sent(b).length, 1);
    assert.equal(quotes(b).length, 2);
    assert.equal(totalOf(b.panel.innerHTML), 120000);
    assert.equal(statusOf(b), CHANGED);
    assert.equal(submitOff(b), false);
    assert.deepEqual(s.charged, []);
    await b.submit();
    assert.equal(sent(b).length, 2);
    assert.deepEqual(s.charged, [120000]);
    assert.equal('payment' in sent(b)[1], pay === 'cod');
  }
});

test('price_changed reads the delivery methods again even at the same item amount', async () => {
  let fee = 6000;
  const s = shop({ methods: () => [{ ...CVS, fee_minor: fee }] });
  const b = await ready(s);
  fee = 9000;
  await b.submit();
  assert.deepEqual(reads(b), [120000, 108000, 108000]);
  assert.equal(totalOf(b.panel.innerHTML), 117000);
  await b.submit();
  assert.deepEqual(s.charged, [117000]);
});

test('the price_changed sentence follows the shell language', async () => {
  const words = {
    'zh-TW': CHANGED,
    'zh-CN': '价格刚刚有变动，请确认新的金额后再提交。',
    'en-US': 'The price has just changed. Check the new amount and submit again.',
    'ja-JP': '価格が変わりました。新しい金額をご確認のうえ、もう一度お進みください。',
    'ko-KR': '가격이 방금 변경되었습니다. 새 금액을 확인한 후 다시 제출해 주세요.',
  };
  for (const [locale, text] of Object.entries(words)) {
    const s = shop();
    const b = await ready(s, { shell: SHELLS[locale] || SHELLS['ja-JP'].replace('ja-JP', 'ko-KR') });
    s.off = 6000;
    await b.submit();
    assert.equal(statusOf(b), text, locale);
  }
});

test('a failed quote leaves the full price shown and charged, and sends no quoted total', async () => {
  const s = shop({ quoteStatus: 503 });
  const b = await ready(s);
  assert.equal(totalOf(b.panel.innerHTML), 126000);
  await b.submit();
  assert.equal('quoted_total_minor' in sent(b)[0], false);
  assert.deepEqual(s.charged, [126000]);

  const coded = await ready(s, { v: { coupon: 'SAVE20' } });
  await coded.submit();
  assert.equal(sent(coded)[0].coupon_code, 'SAVE20', 'the code is still sent');
  assert.equal('quoted_total_minor' in sent(coded)[0], false);
});

test('a backend without member prices: a code works as before, no code shows nothing, the new field is never sent', async () => {
  const s = shop({ old: true });
  const plain = await ready(s);
  assert.equal(totalOf(plain.panel.innerHTML), 126000);
  assert.doesNotMatch(plain.panel.innerHTML, /dc-ecpay-coupon-err/);
  assert.equal(statusOf(plain), '');
  await plain.submit();
  assert.deepEqual(s.charged, [126000]);
  const coded = await ready(s);
  await coded.coupon('SAVE20');
  assert.equal(totalOf(coded.panel.innerHTML), 106000);
  await coded.submit();
  assert.deepEqual(s.charged, [126000, 106000]);
  for (const b of [plain, coded]) assert.equal('quoted_total_minor' in sent(b)[0], false);
});

test('a failed delivery read ends in price_changed, never in a silent charge, and the next press succeeds', async () => {
  // Free delivery from 1,100: the member price brings a fee back that the failed read did not show.
  const methods = (items) => [{ ...HOME, fee_minor: items >= 110000 ? 0 : 6000, free_threshold_minor: 110000 }];
  for (const pay of ['card', 'cod']) {
    const s = shop({ methods });
    const html = await productHtml({ coupon_entry: true });
    let first = true;
    const b = browser(html, (u, body) => {
      if (u.includes('delivery-options')) { s.readFails = !first; first = false; }
      return s.respond(u, body);
    }, { href: 'https://site.example/shop/tea-bowl?store_ref=x', session: session(pay, HOME.sub_type) });
    await b.settle();
    assert.equal(totalOf(b.panel.innerHTML), 108000);
    first = true;
    await b.submit();
    assert.deepEqual(s.charged, []);
    assert.equal(statusOf(b), CHANGED);
    assert.deepEqual(reads(b), [120000, 108000, 108000], 'read again although the amount is the same');
    assert.equal(totalOf(b.panel.innerHTML), 114000);
    await b.submit();
    assert.deepEqual(s.charged, [114000]);
    assert.equal('payment' in sent(b)[1], pay === 'cod');
  }
});

test('a rate that leaves nothing to charge keeps submit off until a later quote answers otherwise', async () => {
  const s = shop({ off: PRICE });
  const b = await ready(s);
  assert.equal(statusOf(b), ERROR);
  assert.equal(submitOff(b), true);
  await b.choose('inv', 'mobile');
  assert.equal(statusOf(b), ERROR, 'another choice does not hide why');
  await b.choose('inv', 'carrier_ecpay');
  await b.submit();
  assert.equal(sent(b).length, 0);
  s.quoteStatus = 503;
  await b.coupon('SAVE5');
  assert.equal(submitOff(b), true, 'a failed quote is no answer');
  s.quoteStatus = 0;
  s.off = 12000;
  await b.coupon('');
  assert.equal(submitOff(b), false);
  assert.equal(statusOf(b), '');
  assert.equal(totalOf(b.panel.innerHTML), 114000);
});

test('a submit that waits on a quote which leaves nothing to charge stops', async () => {
  for (const extra of [{}, { coupon_entry: true }]) {
    const g = gate();
    const s = shop({ off: PRICE, quoteGate: g });
    const b = await ready(s, { extra });
    assert.equal(submitOff(b), false, 'the sheet does not wait');
    await b.submit();
    g.open();
    await b.settle();
    assert.equal(sent(b).length, 0);
    assert.equal(statusOf(b), ERROR);
    assert.equal(submitOff(b), true);
  }
});

test('a later quote does not open a shop that takes no payments', async () => {
  const s = shop();
  const b = browser(await productHtml({ coupon_entry: true }), (u, body) => (u === '/api/v2/ecpay/checkout' ? { status: 409, body: { error: 'checkout_unavailable', checkout_available: false } } : s.respond(u, body)), { href: 'https://site.example/shop/tea-bowl?store_ref=x', session: session() });
  await b.settle();
  await b.submit();
  assert.equal(submitOff(b), true);
  const sentence = statusOf(b);
  s.off = PRICE;
  await b.coupon('SAVE5');
  assert.equal(statusOf(b), sentence);
  s.off = 12000;
  await b.coupon('SAVE20');
  assert.equal(totalOf(b.panel.innerHTML), 106000);
  assert.equal(submitOff(b), true);
  assert.equal(statusOf(b), sentence);
});

test('back from the store map without a code, cash on delivery stays when the member price allows it and goes when not', async () => {
  // Refused at the full price, allowed at the member price.
  const s = shop({ methods: (items) => [{ ...CVS, cod_available: items <= 110000 }] });
  const b = await ready(s, { extra: {}, pay: 'cod' });
  assert.match(b.panel.innerHTML, /name="dc-ecpay-pay" value="cod" checked/);
  await b.submit();
  assert.deepEqual(sent(b)[0].payment, { method: 'cod' });
  // No discount, so the methods are not read again; the choice is reset all the same.
  const none = shop({ off: 0, methods: () => [{ ...CVS, cod_available: false }, HOME] });
  const n = await ready(none, { pay: 'cod' });
  assert.deepEqual(reads(n), [120000]);
  await n.choose('ship', HOME.sub_type);
  assert.match(n.panel.innerHTML, /name="dc-ecpay-pay" value="card" checked/);
});

test('a submit during the opening quote stops when the total rose and goes on when it fell', async () => {
  // Free delivery from 1,100: 1,200 without a fee becomes 1,090 plus 120.
  const rise = { off: 11000, methods: (items) => [{ ...HOME, fee_minor: items >= 110000 ? 0 : 12000 }] };
  for (const extra of [{}, { coupon_entry: true }]) for (const pay of ['card', 'cod']) {
    const up = gate();
    const s = shop({ ...rise, quoteGate: up });
    const b = await ready(s, { extra, pay, ship: HOME.sub_type });
    assert.equal(totalOf(b.panel.innerHTML), 120000);
    await b.submit();
    up.open();
    await b.settle();
    assert.equal(sent(b).length, 0);
    assert.equal(totalOf(b.panel.innerHTML), 121000);
    assert.equal(statusOf(b), CHANGED);
    await b.submit();
    assert.deepEqual(s.charged, [121000]);

    const down = gate();
    const f = shop({ quoteGate: down });
    const c = await ready(f, { extra, pay });
    await c.submit();
    assert.equal(sent(c).length, 0);
    down.open();
    await c.settle();
    assert.equal(sent(c)[0].quoted_total_minor, 114000);
    assert.equal('payment' in sent(c)[0], pay === 'cod');
    assert.deepEqual(f.charged, [114000]);
  }
});

test('the total at the press is the one on the sheet, also between a quote and its delivery read', async () => {
  const s = shop();
  const b = await ready(s);
  await b.coupon('SAVE20');
  const read = gate();
  s.readGate = read;
  await b.coupon('');
  assert.equal(totalOf(b.panel.innerHTML), 106000, 'the higher amount is quoted but not shown yet');
  await b.submit();
  read.open();
  await b.settle();
  assert.equal(sent(b).length, 0);
  assert.equal(totalOf(b.panel.innerHTML), 114000);
  assert.equal(statusOf(b), CHANGED);
});

test('an order sent once more without its invoice keeps the total of the press', async () => {
  // The code is cleared while the first order is out, so the sheet shows a higher total when it is refused.
  const s = shop();
  const out = gate();
  let b = null;
  b = browser(await productHtml({ coupon_entry: true }), async (u, body) => {
    if (u === '/api/v2/ecpay/checkout' && body.invoice) { await out; return { status: 400, body: { error: 'invoice_not_offered' } }; }
    return s.respond(u, body);
  }, { href: 'https://site.example/shop/tea-bowl?store_ref=x', session: session('card', CVS.sub_type, { coupon: 'SAVE20' }) });
  await b.settle();
  await b.submit();
  await b.coupon('');
  assert.equal(totalOf(b.panel.innerHTML), 114000);
  out.open();
  await b.settle();
  assert.equal(sent(b).length, 1);
  assert.equal(statusOf(b), CHANGED);
  assert.deepEqual(s.charged, []);
});

test('the note for the result page carries the member discount, for card and cash on delivery', async () => {
  const card = await ready(shop(), { extra: {} });
  await card.submit();
  assert.deepEqual(kept(card), { order_id: 'order-1', sub_type: 'UNIMARTC2C', logistics_type: 'CVS', fee_minor: 6000, currency: 'TWD', invoice: true });
  const cod = await ready(shop(), { extra: {}, pay: 'cod' });
  await cod.submit();
  assert.deepEqual(kept(cod), {
    order_id: 'order-1', sub_type: 'UNIMARTC2C', logistics_type: 'CVS', fee_minor: 6000, currency: 'TWD', invoice: true, cod: true, total_minor: 114000,
    lines: [{ name: 'Tea bowl', qty: 1, amount_minor: 120000 }, { kind: 'discount', qty: 1, amount_minor: -12000 }],
  });
});

test('a quote that arrives while the buyer types keeps the text and the focus', async () => {
  const g = gate();
  const b = browser(await productHtml({}), shop({ quoteGate: g }).respond);
  await b.press();
  b.document.activeElement = b.field('name', '');
  b.type('name', 'Lin');
  g.open();
  await b.settle();
  assert.equal(discountOf(b.panel.innerHTML), 12000);
  assert.match(b.panel.innerHTML, /data-ecpay-field="name" value="Lin"/);
  assert.equal(b.document.activeElement && b.document.activeElement.key, 'name');
});
