import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// On a page with a payment-method choice, the email field ECPay asks for goes away when another method
// is chosen, and the status line stands between the field and the button while the field is open.

const here = path.dirname(fileURLToPath(import.meta.url));
const emitter = path.join(here, 'emit-shop-function.mjs');
const temp = mkdtempSync(path.join(os.tmpdir(), 'native-email-follows-rail-'));
const contract = path.join(temp, 'site-api-transport.contract.json');
writeFileSync(contract, JSON.stringify({
  bindingName: 'RSP',
  checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
  forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }, { match: 'exact', value: '/checkout/success', methods: ['GET'] }],
  verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
  onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));

const SHELL = '<!doctype html><html lang="en-US"><head><title>Donor</title></head><body><main>GRID</main></body></html>';
function product(slug, sku, commerce = {}, copy = {}) {
  return {
    slug,
    copy: { name: `Item ${slug}`, description_html: '<p>Copy</p>', media: [], requires_shipping: false, ...copy },
    commerce: { sku, product_id: `p-${sku}`, variant_id: `v-${sku}`, currency: 'USD', unit_price: 1900, tracked: false, status: 'IN_STOCK', checkout_rails: ['stripe', 'ecpay'], ...commerce },
  };
}
let built = 0;
async function render(pathname, body, siteId = 'site-follow') {
  const out = path.join(temp, `shop-${built++}.mjs`);
  execFileSync('node', [emitter, '--api-contract', contract, '--site-id', siteId, '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }]), '--api', 'https://api.example', '--out', out], { stdio: 'pipe' });
  const mod = await import(`${pathToFileURL(out).href}?${Date.now()}`);
  const response = await mod.default.fetch(new Request(`https://site.example${pathname}`), {
    ASSETS: { fetch: async () => new Response(SHELL) },
    RSP: { fetch: async () => Response.json({ ok: true, source: 'native', ...body }) },
  });
  return response.text();
}
const page = (commerce) => render('/shop/tee', { item: product('tee', 'tee-sku', commerce) });
const grid = (items) => render('/shop', { items });
const nativeScript = (html) => {
  const found = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.startsWith('(function(){const C='));
  assert.ok(found, 'the native checkout script is on the page');
  return found;
};

// A just-enough tree: attribute selectors, :checked, closest, and the child moves the script makes.
function el(tag, attrs = {}) {
  const node = {
    tag, attrs: { ...attrs }, children: [], parentElement: null, value: '', checked: false, disabled: false, textContent: '', listeners: {},
    setAttribute(n, v) { this.attrs[n] = String(v); },
    removeAttribute(n) { delete this.attrs[n]; },
    getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; },
    appendChild(c) { if (c.parentElement) c.parentElement.removeChild(c); c.parentElement = this; this.children.push(c); return c; },
    insertBefore(c, ref) { if (c.parentElement) c.parentElement.removeChild(c); c.parentElement = this; this.children.splice(this.children.indexOf(ref), 0, c); return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentElement = null; return c; },
    addEventListener(t, h) { this.listeners[t] = h; },
    focus() {},
    matches(sel) { return test1(this, sel); },
    closest(sel) { for (let n = this; n; n = n.parentElement) if (test1(n, sel)) return n; return null; },
    querySelector(sel) { return all(this, sel)[0] || null; },
    querySelectorAll(sel) { return all(this, sel); },
  };
  return node;
}
function test1(n, sel) {
  const checked = sel.endsWith(':checked');
  const base = checked ? sel.slice(0, -':checked'.length) : sel;
  const m = base.match(/^\[([a-z-]+)(?:="([^"]*)")?\]$/);
  if (!m) return false;
  if (!(m[1] in n.attrs)) return false;
  if (m[2] !== undefined && n.attrs[m[1]] !== m[2]) return false;
  return !checked || n.checked === true;
}
function all(root, sel) {
  const out = [];
  const walk = (n) => { for (const c of n.children) { if (sel.split(',').some((s) => test1(c, s.trim()))) out.push(c); walk(c); } };
  walk(root);
  return out;
}

// One buy holder: payment choice, optional coupon, button, status line (the order the page renders).
function holder(sku, { coupon = false } = {}) {
  const root = el('div', { class: 'st-native-actions' });
  const set = el('fieldset', { 'data-native-rails': '' });
  const radios = ['stripe', 'ecpay'].map((value, i) => {
    const r = el('input', { type: 'radio', name: `native-rail-${sku}`, value, 'data-native-rail-choice': '' });
    r.value = value;
    r.checked = i === 0;
    set.appendChild(r);
    return r;
  });
  root.appendChild(set);
  if (coupon) root.appendChild(el('div', { 'data-native-coupon': '' }));
  const button = el('button', { 'data-native-sku': sku });
  button.textContent = 'Buy now';
  const status = el('p', { 'data-native-status': '' });
  root.appendChild(button);
  root.appendChild(status);
  const names = () => root.children.map((c) => c.attrs['data-native-email'] !== undefined ? 'email' : c.attrs['data-native-rails'] !== undefined ? 'choice' : c.attrs['data-native-coupon'] !== undefined ? 'coupon' : c.attrs['data-native-status'] !== undefined ? 'status' : c.tag);
  const pick = (value) => { for (const r of radios) r.checked = r.value === value; return radios.find((r) => r.checked); };
  return { root, set, radios, button, status, names, pick, field: () => root.querySelector('[data-native-email-field]'), wrap: () => root.querySelector('[data-native-email]') };
}

function drive(html, holders, respond, lines = [{ sku: 'tee-sku', qty: 1 }]) {
  const handlers = {};
  const document = { documentElement: { lang: 'en-US' }, addEventListener(t, h) { handlers[t] = h; }, createElement: (tag) => el(tag), body: el('body'), querySelector: (sel) => holders.flatMap((h) => all(h.root, sel))[0] || null };
  const calls = [];
  let cartReads = 0;
  for (const h of holders) h.button.ownerDocument = document;
  new Function('document', 'fetch', 'window', nativeScript(html))(
    document,
    async (url, init) => { if (url === '/api/cart') { cartReads += 1; return Response.json({ lines }); } calls.push({ url, init }); return respond(url, init); },
    { location: { assign() {} } },
  );
  return {
    calls, handlers, cartReads: () => cartReads,
    press: (h) => handlers.click({ target: { closest: (s) => (s === '[data-native-sku]' ? h.button : null) } }),
    change: (radio) => handlers.change({ target: radio }),
  };
}
const askEmail = async () => Response.json({ error: 'customer_email_required' }, { status: 422 });

test('choosing another method removes the field, its value and the message, and the status returns after the button', async () => {
  const html = await page({});
  const h = holder('tee-sku');
  const ui = drive(html, [h], askEmail);
  await ui.press(h);
  assert.deepEqual(h.names(), ['choice', 'email', 'status', 'button'], 'choice, field, error, button');
  assert.equal(h.status.textContent, 'Enter your email address to continue to payment.');
  assert.equal(h.status.attrs['data-ejecta-status-tone'], 'error');
  h.field().value = 'buyer@example.com';
  ui.change(h.pick('stripe'));
  assert.equal(h.field(), null);
  assert.equal(h.wrap(), null);
  assert.equal(h.status.textContent, '');
  assert.equal('data-ejecta-status-tone' in h.status.attrs, false);
  assert.deepEqual(h.names(), ['choice', 'button', 'status']);
});

test('a coupon field stays above the email field, which stands above the status line and the button', async () => {
  const html = await grid([product('tee', 'tee-sku')]);
  const h = holder('tee-sku', { coupon: true });
  const ui = drive(html, [h], askEmail);
  await ui.press(h);
  assert.deepEqual(h.names(), ['choice', 'coupon', 'email', 'status', 'button']);
  ui.change(h.pick('stripe'));
  assert.deepEqual(h.names(), ['choice', 'coupon', 'button', 'status']);
});

test('choosing ECPay again shows no field until the server asks again', async () => {
  const html = await page({});
  const h = holder('tee-sku');
  const ui = drive(html, [h], askEmail);
  await ui.press(h);
  ui.change(h.pick('stripe'));
  ui.change(h.pick('ecpay'));
  assert.equal(h.field(), null);
  assert.deepEqual(h.names(), ['choice', 'button', 'status']);
  await ui.press(h);
  assert.ok(h.field(), 'the field comes back when ECPay asks again');
  assert.deepEqual(h.names(), ['choice', 'email', 'status', 'button']);
});

test('the typed value is not sent to another method, and the retry does not add the item again', async () => {
  const html = await page({});
  const h = holder('tee-sku');
  let ask = true;
  const ui = drive(html, [h], async (url) => {
    if (url === '/api/cart/items') return Response.json({ ok: true });
    return ask ? askEmail() : Response.json({ redirect_url: 'https://pay.example/session' });
  }, []);
  await ui.press(h);
  h.field().value = 'buyer@example.com';
  ui.change(h.pick('stripe'));
  ask = false;
  await ui.press(h);
  const sent = ui.calls.filter((c) => c.url === '/api/checkout');
  assert.equal(sent.length, 2);
  assert.deepEqual(JSON.parse(sent[1].init.body), { lang: 'en-US', payment_rail: 'stripe' });
  assert.equal(ui.calls.filter((c) => c.url === '/api/cart/items').length, 1, 'the cart line is added once');
  assert.equal(ui.cartReads(), 1, 'the retry does not read the cart again');
});

test('choosing ECPay while its field is open leaves the field and the message', async () => {
  const html = await page({});
  const h = holder('tee-sku');
  const ui = drive(html, [h], askEmail);
  await ui.press(h);
  h.field().value = 'buyer@example.com';
  ui.change(h.pick('ecpay'));
  assert.equal(h.field().value, 'buyer@example.com');
  assert.equal(h.status.textContent, 'Enter your email address to continue to payment.');
  assert.deepEqual(h.names(), ['choice', 'email', 'status', 'button']);
});

test('with no field open, changing the method leaves the status line and its tone as they are', async () => {
  const html = await page({});
  const h = holder('tee-sku');
  const ui = drive(html, [h], async () => Response.json({ error: 'nope' }, { status: 500 }));
  await ui.press(h);
  const failure = h.status.textContent;
  assert.ok(failure);
  ui.change(h.pick('stripe'));
  assert.equal(h.status.textContent, failure);
  assert.equal(h.status.attrs['data-ejecta-status-tone'], 'error');
  assert.deepEqual(h.names(), ['choice', 'button', 'status']);
});

test('on a listing, changing one card leaves the other card field and message', async () => {
  const html = await grid([product('a', 'sku-a'), product('b', 'sku-b')]);
  const a = holder('tee-sku');
  const b = holder('tee-sku');
  const ui = drive(html, [a, b], askEmail);
  await ui.press(a);
  await ui.press(b);
  b.status.textContent = 'Enter your email address to continue to payment.';
  ui.change(b.pick('stripe'));
  assert.equal(b.field(), null);
  assert.ok(a.field(), 'the first card keeps its field when the second one changes');
  b.pick('ecpay');
  await ui.press(b);
  b.status.textContent = 'Enter your email address to continue to payment.';
  ui.change(a.pick('stripe'));
  assert.equal(a.field(), null);
  assert.equal(a.status.textContent, '');
  assert.ok(b.field(), 'the other card keeps its field');
  assert.equal(b.status.textContent, 'Enter your email address to continue to payment.');
  assert.deepEqual(b.names(), ['choice', 'email', 'status', 'button']);
});

test('a product page with the in-page ECPay checkout: a field opened after it fell back also goes away', async () => {
  const html = await render('/shop/bowl', { item: product('bowl', 'tee-sku', { currency: 'TWD', unit_price: 120000, tracked: true, available: 3, reserved: 0 }, { requires_shipping: true }) });
  assert.match(html, /data-native-ecpay-sku="tee-sku"/);
  assert.ok(html.includes("document.addEventListener('change'"), 'the change listener is on the page');
  const h = holder('tee-sku');
  const ui = drive(html, [h], askEmail);
  await ui.press(h);
  assert.ok(h.field());
  ui.change(h.pick('stripe'));
  assert.equal(h.field(), null);
  assert.deepEqual(h.names(), ['choice', 'button', 'status']);
});

test('the change listener is emitted only on a page with a payment choice', async () => {
  for (const html of [await page({ checkout_rails: undefined }), await page({ checkout_rail: 'ecpay', checkout_rails: undefined }), await grid([product('a', 'sku-a', { checkout_rails: undefined })])]) {
    assert.doesNotMatch(html, /addEventListener\('change'/);
    assert.doesNotMatch(html, /data-native-email\]/);
  }
  assert.match(await page({}), /addEventListener\('change'/);
});
