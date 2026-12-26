import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatMoney } from './product-page-core.js';
import { nativeAddressBefore } from './fixtures/native-address-before.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const emitter = path.join(here, 'emit-shop-function.mjs');
// The shop API base the emitter now REQUIRES once a storefront is declared. A synthetic origin:
// the emitter stopped carrying a baked hostname when this package moved to the public engine, and
// what these tests are about is the routing, not whose backend it is. See emit-shop-function.mjs.
//
// 🔴 Appended AFTER ...args so an explicit --api in a call still wins — arg() takes the first match.
const SHOP_API_BASE = 'https://api.example';
const temp = mkdtempSync(path.join(os.tmpdir(), 'storefront-source-routing-'));
const contract = path.join(temp, 'site-api-transport.contract.json');
writeFileSync(contract, JSON.stringify({
  bindingName: 'RSP',
  checkoutResult: { path: '/checkout/success', method: 'GET', orderParam: 'order_id', outcomePath: '/api/v2/shop/checkout/outcome' },
  forward: [
    { match: 'prefix', value: '/api/', methods: ['GET', 'POST'] },
    { match: 'exact', value: '/checkout/success', methods: ['GET'] },
  ],
  verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
  onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));

function emit(name, args) {
  const out = path.join(temp, `${name}.mjs`);
  execFileSync('node', [emitter, '--api-contract', contract, ...args, '--api', SHOP_API_BASE, '--out', out], { stdio: 'pipe' });
  return { out, load: () => import(`${pathToFileURL(out).href}?${Date.now()}-${Math.random()}`) };
}

// 🔴 No `--api` here, and SQUARE_SHOP_API_BASE is stripped from the child's environment rather
// than inherited. One of the failures below is precisely "no shop API base was given" — and the
// emitter reads that variable as a fallback, so a developer who happens to have it exported would
// run a test that measures the opposite of what it claims. A negative test has to be immune to
// the shell that launched it.
function emitFailure(name, args) {
  const out = path.join(temp, `${name}.mjs`);
  const env = { ...process.env };
  delete env.SQUARE_SHOP_API_BASE;
  const result = spawnSync('node', [emitter, '--api-contract', contract, ...args, '--out', out], { encoding: 'utf8', env });
  return { out, result };
}

const shell = '<!doctype html><html data-theme="reef"><head><title>Donor</title></head><body><header>NAV</header><main>GRID</main><footer>FOOT</footer></body></html>';
const product = {
  slug: 'reef-tee',
  copy: { name: 'Reef Tee', description_html: '<p>Repo-backed copy</p>', image_ref: '/tee.jpg', media: [{ url: '/tee.jpg' }], requires_shipping: true },
  commerce: { sku: 'tee-sku', product_id: 'p1', variant_id: 'catalog-variant', currency: 'USD', unit_price: 1900, tracked: true, available: 2, reserved: 0, status: 'IN_STOCK' },
};

// Fixed native facts and fresh Responses keep emitted-worker assertions deterministic.
async function nativeHeadFixture(name, { shopPath = '/shop', siteName, donor = shell, item = product, status = 200, binding = true, payload, rspError = false } = {}) {
  const { load } = emit(name, ['--site-id', 'site-meta',
    ...(siteName === undefined ? [] : ['--name', siteName]),
    '--shops', JSON.stringify([{ shopPath }]),
    '--storefronts', JSON.stringify([{ path: shopPath, source: 'native' }])]);
  const mod = await load();
  const assets = [], projections = [];
  const env = { ASSETS: { fetch: async request => {
    assets.push(new URL(request.url).pathname);
    return donor === null ? new Response('missing', { status: 404 }) : new Response(donor);
  } } };
  if (binding) env.RSP = { fetch: async request => {
    projections.push(new URL(request.url));
    if (rspError) throw new Error('projection unavailable');
    return Response.json(payload === undefined ? { ok: true, source: 'native', item, items: [item] } : payload, { status });
  } };
  return { mod, env, assets, projections, shopPath };
}
async function storefrontHeadSnapshot(mod, request, env, ctx) {
  const response = await mod.default.fetch(request, env, ctx);
  return { response, status: response.status, headers: Object.fromEntries(response.headers), html: await response.text() };
}
const storefrontHeadHead = html => (html.match(/<head>([\s\S]*?)<\/head>/i) || [])[1];
const nativeHeadHead = [
  '<title>Reef Tee</title>',
  '<meta name="description" content="Repo-backed copy">',
  '<meta property="og:type" content="product">',
  '<meta property="og:title" content="Reef Tee">',
  '<meta property="og:description" content="Repo-backed copy">',
  '<meta property="og:image" content="/tee.jpg">',
  '<meta property="og:url" content="https://site.example/shop/reef-tee">',
  '<meta name="twitter:card" content="summary_large_image">',
  '<meta name="twitter:title" content="Reef Tee">',
  '<meta name="twitter:description" content="Repo-backed copy">',
  '<meta name="twitter:image" content="/tee.jpg">',
  '<link rel="canonical" href="https://site.example/shop/reef-tee">'
].join('\n');

test('native product head: native detail replaces the complete donor head and preserves residual metadata', async () => {
  const residual = '<meta name="robots" content="follow"><link rel="alternate" href="/ja/shop/">' +
    '<script type="application/ld+json">{"@type":"WebSite","name":"Donor"}</script>';
  const donor = shell.replace('<title>Donor</title>', '<title>Donor</title><meta name="description" content="Donor description">' +
    '<meta property="og:type" content="website"><meta property="og:title" content="Donor OG"><meta property="og:site_name" content="Donor site">' +
    '<meta property="og:description" content="Donor description"><meta property="og:image" content="/donor.jpg"><meta property="og:url" content="https://site.example/shop/">' +
    '<meta name="twitter:card" content="summary"><meta name="twitter:title" content="Donor Twitter"><meta name="twitter:description" content="Donor description">' +
    '<meta name="twitter:image" content="/donor.jpg"><link rel="canonical" href="https://site.example/shop/">' + residual);
  const fixture = await nativeHeadFixture('meta-native-complete-head', { donor });
  const page = await storefrontHeadSnapshot(fixture.mod, new Request('https://site.example/shop/reef-tee?share=1'), fixture.env);
  assert.equal(page.status, 200);
  assert.equal(storefrontHeadHead(page.html), residual + nativeHeadHead + '\n');
  assert.equal((page.html.match(/application\/ld\+json/g) || []).length, 1);
  assert.doesNotMatch(page.html, /"@type":"(?:Product|Offer)"/);
  assert.deepEqual(fixture.assets, ['/shop/']);
  assert.equal(fixture.projections[0].searchParams.get('slug'), 'reef-tee');
});

test('native product head: native title follows the site-name rule and empty names retain donor bytes', async () => {
  for (const [siteName, title] of [[undefined, 'Reef Tee'], ['Example Studio', 'Reef Tee — Example Studio']]) {
    const fixture = await nativeHeadFixture('meta-native-title-' + (siteName ? 'named' : 'unnamed'), { siteName });
    const page = await storefrontHeadSnapshot(fixture.mod, new Request('https://site.example/shop/reef-tee'), fixture.env);
    assert.match(page.html, new RegExp('<title>' + title + '</title>'));
    assert.match(page.html, /<meta property="og:title" content="Reef Tee">/);
    assert.match(page.html, /<meta name="twitter:title" content="Reef Tee">/);
  }
  const donor = shell.replace('<title>Donor</title>', '<title data-donor="kept"> Donor &amp; name </title>\n' +
    '<meta name="description" content="Donor description"><meta property="og:title" content="Donor OG">\n' +
    '<meta name="twitter:title" content="Donor Twitter"><link rel="canonical" href="https://site.example/shop/">');
  for (const [index, name] of ['', ' \t\n ', undefined].entries()) {
    const item = { ...product, copy: { ...product.copy, name } };
    for (const siteName of [undefined, 'Example Studio']) {
      const fixture = await nativeHeadFixture('meta-native-empty-name-' + index + '-' + (siteName ? 'named' : 'unnamed'), { donor, item, siteName });
      const page = await storefrontHeadSnapshot(fixture.mod, new Request('https://site.example/shop/reef-tee'), fixture.env);
      assert.equal(page.status, 200);
      assert.equal(storefrontHeadHead(page.html), storefrontHeadHead(donor), 'an empty mapped name keeps every donor head byte');
      assert.match(page.html, /class="dc-native-buy" data-native-sku="tee-sku"/, 'the usable item still renders its native body');
      assert.equal(page.headers['cache-control'], 'public, max-age=60, must-revalidate');
    }
  }
});

test('native product head: empty native description falls back to the product name in all three tags', async () => {
  for (const [index, description_html] of ['', ' <p> </p>\n'].entries()) {
    const item = { ...product, copy: { ...product.copy, description_html } };
    const fixture = await nativeHeadFixture('meta-native-empty-description-' + index, { item });
    const page = await storefrontHeadSnapshot(fixture.mod, new Request('https://site.example/shop/reef-tee'), fixture.env);
    const head = storefrontHeadHead(page.html);
    assert.match(head, /<meta name="description" content="Reef Tee">/);
    assert.match(head, /<meta property="og:description" content="Reef Tee">/);
    assert.match(head, /<meta name="twitter:description" content="Reef Tee">/);
    assert.doesNotMatch(head, /Repo-backed copy|Donor/);
  }
});

test('native product head: native images use first nonempty media then image-ref and omit absent images', async () => {
  for (const [name, media, image_ref, expected] of [
    ['media', [null, { url: '' }, { url: '/first.jpg' }, { url: '/second.jpg' }], '/fallback.jpg', '/first.jpg'],
    ['image-ref', [], '/fallback.jpg', '/fallback.jpg'],
    ['no-media', undefined, '/fallback.jpg', '/fallback.jpg'],
    ['absent', [], '', '']
  ]) {
    const item = { ...product, copy: { ...product.copy, media, image_ref } };
    const fixture = await nativeHeadFixture('meta-native-image-' + name, { item });
    const page = await storefrontHeadSnapshot(fixture.mod, new Request('https://site.example/shop/reef-tee'), fixture.env);
    const head = storefrontHeadHead(page.html);
    if (expected) {
      assert.equal(head.includes('<meta property="og:image" content="' + expected + '">'), true, name);
      assert.equal(head.includes('<meta name="twitter:image" content="' + expected + '">'), true, name);
      assert.match(head, /content="summary_large_image"/);
      assert.equal(page.html.includes('<img class="st-img" src="' + expected + '"'), true);
    } else {
      assert.doesNotMatch(head, /(?:og|twitter):image/);
      assert.match(head, /content="summary"/);
      assert.doesNotMatch(page.html, /<img class="st-img"/);
    }
  }
});

test('native product head: escaping and localized custom shop canonicals use product facts and request origin', async () => {
  const item = { ...product, slug: '布&"絹', copy: { ...product.copy,
    name: '布 & "絹" <特製>', description_html: '<p>Soft & "silk"\'s</p><p>cloth</p>',
    media: [{ url: 'https://images.example/cloth?a=1&label="silk"\'s' }] } };
  for (const [index, shopPath] of ['/ja/store', '/custom/wares'].entries()) {
    const fixture = await nativeHeadFixture('meta-native-escaped-' + index, { item, shopPath, siteName: 'Studio & "Craft"' });
    const page = await storefrontHeadSnapshot(fixture.mod, new Request('https://shop.example' + shopPath + '/' + encodeURIComponent(item.slug) + '?share=untrusted'), fixture.env);
    const head = storefrontHeadHead(page.html);
    const canonical = 'https://shop.example' + shopPath + '/布&amp;&quot;絹';
    assert.match(head, /<title>布 &amp; &quot;絹&quot; &lt;特製&gt; — Studio &amp; &quot;Craft&quot;<\/title>/);
    assert.match(head, /<meta property="og:title" content="布 &amp; &quot;絹&quot; &lt;特製&gt;">/);
    assert.match(head, /<meta name="twitter:title" content="布 &amp; &quot;絹&quot; &lt;特製&gt;">/);
    for (const tag of ['<meta name="description"', '<meta property="og:description"', '<meta name="twitter:description"']) {
      assert.equal(head.includes(tag + ' content="Soft &amp; &quot;silk&quot;&#39;s cloth">'), true);
    }
    for (const tag of ['<meta property="og:image"', '<meta name="twitter:image"']) {
      assert.equal(head.includes(tag + ' content="https://images.example/cloth?a=1&amp;label=&quot;silk&quot;&#39;s">'), true);
    }
    assert.equal(head.includes('<meta property="og:url" content="' + canonical + '">'), true);
    assert.equal(head.includes('<link rel="canonical" href="' + canonical + '">'), true);
    assert.doesNotMatch(head, /share=untrusted/);
    assert.deepEqual(fixture.assets, [shopPath + '/']);
  }
});

test('native product head: native body checkout cache failures and provider head bytes stay compatible', async () => {
  const fixture = await nativeHeadFixture('meta-native-body-control');
  const page = await storefrontHeadSnapshot(fixture.mod, new Request('https://site.example/shop/reef-tee'), fixture.env);
  assert.equal(nativeAddressBefore(page.html.slice(page.html.indexOf('<body>'))), OLD_SHAPE_DETAIL.slice(OLD_SHAPE_DETAIL.indexOf('<body>')));
  assert.equal(page.headers['cache-control'], 'public, max-age=60, must-revalidate');
  assert.match(page.html, /class="dc-native-buy" data-native-sku="tee-sku"/);
  const ui = driveNativeCheckout(page.html, async url => url === '/api/cart/items'
    ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] }) : Response.json({ checkout_url: 'https://checkout.example/order' }));
  await ui.click();
  assert.deepEqual(ui.calls.map(call => call.url), ['/api/cart/items', '/api/checkout']);
  for (const [name, options, status] of [
    ['not-found', { status: 404 }, 404], ['unavailable', { status: 503 }, 503],
    ['binding-error', { rspError: true }, 503], ['invalid-projection', { payload: null }, 503],
    ['wrong-source', { payload: { ok: true, source: 'provider', item: product } }, 503],
    ['missing-binding', { binding: false }, 503], ['missing-shell', { donor: null }, 503],
    ['invalid-item', { item: {} }, 200]
  ]) {
    const failed = await nativeHeadFixture('meta-native-head-failure-' + name, options);
    const result = await storefrontHeadSnapshot(failed.mod, new Request('https://site.example/shop/reef-tee'), failed.env);
    assert.equal(result.status, status, name);
    assert.equal(result.headers['cache-control'], 'public, max-age=60, must-revalidate', name);
    if (options.donor !== null) assert.equal(storefrontHeadHead(result.html), '<title>Donor</title>', name);
    assert.doesNotMatch(result.html, /class="dc-native-buy" data-native-sku=/, name);
  }
  const grid = await storefrontHeadSnapshot(fixture.mod, new Request('https://site.example/shop'), fixture.env);
  assert.equal(storefrontHeadHead(grid.html), '<title>Donor</title>', 'the shop head is unchanged');
  fixture.env.ASSETS.fetch = async () => { throw new Error('shell unavailable'); };
  await assert.rejects(() => fixture.mod.default.fetch(new Request('https://site.example/shop/reef-tee'), fixture.env), /shell unavailable/);
  const originalFetch = globalThis.fetch;
  const originalCaches = globalThis.caches;
  globalThis.caches = undefined;
  try {
    // Literal base heads pin provider ordering, escaping, whitespace and fallback bytes.
    const products = [
      [{ variation_id: 'tee-1', name: 'Reef Tee', slug: 'reef-tee', display_price: 19, currency: 'USD' },
        `<title>Reef Tee — Example Studio</title>
<meta name="description" content="Reef Tee">
<meta property="og:type" content="product">
<meta property="og:title" content="Reef Tee">
<meta property="og:description" content="Reef Tee">
<meta property="og:url" content="https://site.example/shop/reef-tee">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="Reef Tee">
<meta name="twitter:description" content="Reef Tee">
<link rel="canonical" href="https://site.example/shop/reef-tee">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Reef Tee","description":"Reef Tee","image":[],"offers":[{"@type":"Offer","price":"19.00","priceCurrency":"USD","availability":"https://schema.org/InStock"}]}</script>`],
      [{ title: '布 & "絹"', description: 'Soft & cloth\nSecond paragraph', images: ['/first.jpg', '/second.jpg'],
        variants: [{ id: 'v1', price_minor: 1900, currency: 'USD', available: true }, { id: 'v2', price_minor: 2300, currency: 'USD', available: false }] },
        String.raw`<title>布 &amp; &quot;絹&quot; — Example Studio</title>
<meta name="description" content="Soft &amp; cloth
Second paragraph">
<meta property="og:type" content="product">
<meta property="og:title" content="布 &amp; &quot;絹&quot;">
<meta property="og:description" content="Soft &amp; cloth
Second paragraph">
<meta property="og:image" content="/first.jpg">
<meta property="og:url" content="https://site.example/shop/reef-tee">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="布 &amp; &quot;絹&quot;">
<meta name="twitter:description" content="Soft &amp; cloth
Second paragraph">
<meta name="twitter:image" content="/first.jpg">
<link rel="canonical" href="https://site.example/shop/reef-tee">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"布 & \"絹\"","description":"Soft & cloth\nSecond paragraph","image":["/first.jpg","/second.jpg"],"offers":[{"@type":"Offer","price":"19.00","priceCurrency":"USD","availability":"https://schema.org/InStock"},{"@type":"Offer","price":"23.00","priceCurrency":"USD","availability":"https://schema.org/OutOfStock"}]}</script>`]
    ];
    for (const rail of ['square', 'stripe']) {
      const { load } = emit('meta-provider-byte-control-' + rail, ['--site-id', 'site-meta', '--name', 'Example Studio',
        '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: rail }])]);
      const candidate = await load();
      const scope = String.raw`<script>(function(){const rail="${rail}",raw=window.fetch;if(!raw)return;window.fetch=function(input,init){let u;try{u=new URL(typeof input==='string'?input:input.url,window.location.href)}catch(e){return raw.apply(this,arguments)}if(u.origin!==window.location.origin||!/^\/api\/v2\/(?:shop|square)\//.test(u.pathname))return raw.apply(this,arguments);u.searchParams.set('payment_rail',rail);const next=Object.assign({},init||{});const headers=new Headers(next.headers||{});const method=(next.method||(input&&input.method)||'GET').toUpperCase();if(method!=='GET'&&method!=='HEAD'&&typeof next.body==='string'&&/application\/json/i.test(headers.get('content-type')||'')){try{next.body=JSON.stringify(Object.assign({},JSON.parse(next.body),{payment_rail:rail}))}catch(e){}}return raw.call(this,u.toString(),next)}})();</script>`;
      for (const [item, expectedHead] of products) {
        globalThis.fetch = async () => Response.json({ item });
        for (const donor of [shell, null]) {
          const env = { ASSETS: { fetch: async () => donor === null ? new Response('missing', { status: 404 }) : new Response(donor) } };
          const request = () => new Request('https://site.example/shop/reef-tee?ignored=1');
          const after = await storefrontHeadSnapshot(candidate, request(), env);
          assert.equal(after.status, 200);
          assert.equal(after.headers['cache-control'], 'public, max-age=60, must-revalidate');
          assert.equal(storefrontHeadHead(after.html), expectedHead + (donor === null ? '' : scope + '\n'), rail);
          assert.match(after.html, /"@type":"Product"/);
        }
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.caches = originalCaches;
  }
});

test('site and guild locators without a descriptor leave /shop to ASSETS', async () => {
  const { load } = emit('source-less', ['--site-id', 'site-a', '--guild', 'guild-a', '--shops', JSON.stringify([{ shopPath: '/shop' }])]);
  const mod = await load();
  let providerCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { providerCalls++; throw new Error('provider must not run'); };
  try {
    const response = await mod.default.fetch(new Request('https://site.example/shop'), {
      ASSETS: { fetch: async () => new Response('STATIC-SHOP') },
      RSP: { fetch: async () => { throw new Error('native must not run'); } },
    });
    assert.equal(await response.text(), 'STATIC-SHOP');
    assert.equal(providerCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a derived provider:square descriptor renders product detail', async () => {
  const { load } = emit('derived-product', ['--site-id', 'site-legacy', '--guild', 'guild-legacy', '--shops', JSON.stringify([{ shopPath: '/shop' }]), '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square', derived: 'raw-square-shop' }])]);
  const mod = await load();
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    return Response.json({ item: { variation_id: 'sq-tee', slug: 'reef-tee', name: 'Reef Tee', display_price: 19, currency: 'USD' } });
  };
  try {
    const env = { ASSETS: { fetch: async () => new Response(shell) } };
    const response = await mod.default.fetch(new Request('https://site.example/shop/reef-tee'), env);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /Reef Tee/);
    assert.match(html, /NAV/);
    assert.match(html, /FOOT/);
    assert.equal(calls[0].pathname, '/api/v2/shop/catalog/item');
    assert.equal(calls[0].searchParams.get('guild_id'), 'guild-legacy');
    // The derived marker is provenance only; source/provider select the rail.
    assert.equal(calls[0].searchParams.get('payment_rail'), 'square');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a derived provider:square descriptor renders provider grid SSR', async () => {
  const { load } = emit('derived-grid', ['--site-id', 'site-legacy', '--guild', 'guild-legacy', '--shops', JSON.stringify([{ shopPath: '/shop' }]), '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square', derived: 'raw-square-shop' }])]);
  const mod = await load();
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    return Response.json({ items: [{ variation_id: 'sq-tee', slug: 'reef-tee', name: 'Reef Tee', display_price: 19, currency: 'USD' }] });
  };
  try {
    const env = { ASSETS: { fetch: async () => new Response(shell) } };
    const response = await mod.default.fetch(new Request('https://site.example/shop'), env);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /square-shop\/0\.11\.7\/square-shop\.js/);
    assert.match(html, /data-payment-rail="square"/);
    assert.equal(calls[0].searchParams.get('payment_rail'), 'square');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a declared native storefront still routes native alongside a derived provider shop', async () => {
  const { load } = emit('mixed-native-and-derived', ['--site-id', 'site-mixed', '--shops', JSON.stringify([{ shopPath: '/shop' }, { shopPath: '/native-shop' }]), '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square', derived: 'raw-square-shop' }, { path: '/native-shop', source: 'native' }])]);
  const mod = await load();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('native must not use provider fetch'); };
  try {
    const env = {
      ASSETS: { fetch: async () => new Response(shell) },
      RSP: { fetch: async (request) => {
        const url = new URL(request.url);
        assert.equal(url.pathname, '/api/v2/storefront/native');
        return Response.json({ ok: true, source: 'native', item: product });
      } },
    };
    const nativeResponse = await mod.default.fetch(new Request('https://site.example/native-shop/reef-tee'), env);
    assert.equal(nativeResponse.status, 200);
    assert.match(await nativeResponse.text(), /data-storefront-source="native"/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('native checkout success wins before transport and uses the native shell in a mixed site', async () => {
  const { load } = emit('mixed-native-checkout-result', ['--site-id', 'site-mixed', '--shops', JSON.stringify([{ shopPath: '/shop' }, { shopPath: '/native-shop' }]), '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'stripe' }, { path: '/native-shop', source: 'native' }])]);
  const mod = await load();
  const assetPaths = [];
  let transportCalls = 0;
  const nativeShell = '<!doctype html><html lang="zh-TW" data-theme="reef"><head><title>商店</title></head><body><header>NATIVE NAV</header><main>GRID</main><footer>NATIVE FOOT</footer></body></html>';
  const response = await mod.default.fetch(new Request('https://site.example/checkout/success?order_id=order-1', { headers: { cookie: 'rsp_session=buyer-1' } }), {
    ASSETS: { fetch: async request => { assetPaths.push(new URL(request.url).pathname); return new Response(nativeShell); } },
    RSP: { fetch: async () => { transportCalls++; return new Response('PLATFORM FALLBACK'); } },
  });
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(transportCalls, 0, 'the native site owns composition before the contract forward');
  assert.deepEqual(assetPaths, ['/native-shop/'], 'a provider /shop is never used as the native result donor');
  assert.match(html, /NATIVE NAV/);
  assert.match(html, /NATIVE FOOT/);
  assert.match(html, /正在確認你的付款/);
  assert.match(html, /ref=order-1/);
  assert.doesNotMatch(html, /order_id=order-1/);
});

test('provider-only and missing-order checkout success retain the transport fallback', async () => {
  for (const [name, storefronts, path] of [
    ['provider-only', [{ path: '/shop', source: 'provider', provider: 'stripe' }], '/checkout/success?order_id=order-1'],
    ['missing order id', [{ path: '/shop', source: 'native' }], '/checkout/success'],
  ]) {
    const { load } = emit('checkout-fallback-' + name.replaceAll(' ', '-'), ['--site-id', 'site-fallback', '--storefronts', JSON.stringify(storefronts)]);
    const mod = await load();
    let assetCalls = 0;
    const response = await mod.default.fetch(new Request('https://site.example' + path), {
      ASSETS: { fetch: async () => { assetCalls++; return new Response('STATIC'); } },
      RSP: { fetch: async request => new Response('FORWARDED:' + new URL(request.url).pathname) },
    });
    assert.equal(await response.text(), 'FORWARDED:/checkout/success', name);
    assert.equal(assetCalls, 0, name);
  }
});

test('a source-less descriptor is rejected before writing a worker artifact', () => {
  const { out, result } = emitFailure('source-less-descriptor', ['--site-id', 'site-stale', '--storefronts', JSON.stringify([{ path: '/shop', compatibility: 'raw-square-shop' }])]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /emit-shop-function: --storefronts\[0\] source is required/);
  assert.equal(existsSync(out), false);
});

test('a provider descriptor requires a supported provider', () => {
  const { out, result } = emitFailure('unsupported-provider', ['--site-id', 'site-stale', '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'paypal' }])]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /emit-shop-function: --storefronts\[0\] provider must be stripe or square/);
  assert.equal(existsSync(out), false);
});

// ── the --api fatal: a gate nobody had watched fail ────────────────────────────────────────
// 🔴 Every other test in this package passes `--api`, so until these three the emitter's loudest
// rule had never been seen red. That rule is the whole basis for "loud, not a silent downgrade":
// an empty base makes a Worker's relative fetch() THROW at request time, which is a shop that
// builds green and has no product pages. The next refactor of arg()'s defaulting would return it
// silently to '' — the exact outcome it exists to prevent — and nothing would have said so.
test('a configured storefront with no --api is fatal, not an empty base', () => {
  const { out, result } = emitFailure('storefront-without-api', ['--site-id', 'site-no-api', '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square' }])]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /no shop API base was given/);
  assert.equal(existsSync(out), false, 'no half-built worker is left on disk');
});

// CONTROL, both directions — without these the test above is satisfied by an emitter that simply
// always dies.
test('CONTROL: the same storefront WITH --api emits', () => {
  const { out } = emit('storefront-with-api', ['--site-id', 'site-with-api', '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square' }])]);
  assert.equal(existsSync(out), true);
});

test('CONTROL: a site with no storefront at all still emits without --api', () => {
  const { out, result } = emitFailure('shopless-without-api', ['--site-id', 'site-shopless', '--storefronts', '[]']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(out), true, 'apiBase is unreachable for a shopless site — it must not be required');
});

test('native grid and detail use an ASSETS shell plus the JSON-only RSP projection', async () => {
  const { load } = emit('native', ['--site-id', 'site-native', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }])]);
  const mod = await load();
  const requests = [];
  const assetPaths = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('native must not use provider fetch'); };
  const env = {
    ASSETS: { fetch: async (request) => { assetPaths.push(new URL(request.url).pathname); return new Response(shell); } },
    RSP: { fetch: async (request) => {
      const url = new URL(request.url);
      requests.push(url);
      assert.equal(url.pathname, '/api/v2/storefront/native');
      assert.equal(url.searchParams.get('site_id'), 'site-native');
      return Response.json(url.searchParams.has('slug') ? { ok: true, source: 'native', item: product } : { ok: true, source: 'native', items: [product] });
    } },
  };
  try {
    const listing = await mod.default.fetch(new Request('https://site.example/shop'), env);
    const listingHtml = await listing.text();
    assert.equal(listing.status, 200);
    assert.match(listingHtml, /data-storefront-source="native"/);
    assert.match(listingHtml, /Reef Tee/);
    assert.match(listingHtml, /NAV/);
    assert.match(listingHtml, /FOOT/);
    assert.match(listingHtml, /data-theme="reef"/);

    const detail = await mod.default.fetch(new Request('https://site.example/shop/reef-tee'), env);
    const detailHtml = await detail.text();
    assert.equal(detail.status, 200);
    assert.match(detailHtml, /Repo-backed copy/);
    assert.equal(requests[1].searchParams.get('slug'), 'reef-tee');
    assert.deepEqual(assetPaths, ['/shop/', '/shop/']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('an emitted native Buy now control posts only the projected SKU before the native checkout contract', async () => {
  const { load } = emit('native-buy', ['--site-id', 'site-native', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }])]);
  const mod = await load();
  const response = await mod.default.fetch(new Request('https://site.example/shop/reef-tee'), {
    ASSETS: { fetch: async () => new Response(shell) },
    RSP: { fetch: async () => Response.json({ ok: true, source: 'native', item: product }) },
  });
  const html = await response.text();
  assert.match(html, /class="dc-native-buy" data-native-sku="tee-sku"/);
  const script = html.match(/<script>([\s\S]*data-native-sku[\s\S]*?)<\/script>/);
  assert.ok(script, 'the actual emitted native page must carry its checkout behavior');

  let click;
  const document = { documentElement: { lang: '' }, addEventListener(type, handler) { if (type === 'click') click = handler; } };
  const status = { textContent: '', attrs: {}, setAttribute(name, value) { this.attrs[name] = String(value); }, removeAttribute(name) { delete this.attrs[name]; }, getAttribute(name) { return this.attrs[name] ?? null; } };
  const button = {
    disabled: false,
    textContent: 'Buy now',
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; },
    getAttribute(name) { return name === 'data-native-sku' ? 'tee-sku' : (this.attrs[name] ?? null); },
    parentElement: { querySelector(selector) { return selector === '[data-native-status]' ? status : null; } },
  };
  const calls = [];
  const browserFetch = async (url, init) => {
    if (url === '/api/cart') return Response.json({ lines: [] }); // cart read: empty, not an add/checkout call
    calls.push({ url, init });
    return url === '/api/cart/items' ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] }) : Response.json({ redirect_url: 'https://pay.example/session' });
  };
  const redirects = [];
  new Function('document', 'fetch', 'window', script[1])(document, browserFetch, { location: { assign(url) { redirects.push(url); } } });
  await click({ target: { closest(selector) { return selector === '[data-native-sku]' ? button : null; } } });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, '/api/cart/items');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.credentials, 'same-origin');
  assert.deepEqual(JSON.parse(calls[0].init.body), { sku: 'tee-sku', qty: 1 });
  assert.doesNotMatch(calls[0].init.body, /price|guild|site_id|variation_id/);
  assert.equal(calls[1].url, '/api/checkout');
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(calls[1].init.body, undefined, 'native checkout identifies the site by same-origin host/session, not a client locator');
  assert.deepEqual(redirects, ['https://pay.example/session']);
});

test('a declared page language rides the native checkout POST as a lang hint', async () => {
  const { load } = emit('native-buy-lang', ['--site-id', 'site-native', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }])]);
  const mod = await load();
  const response = await mod.default.fetch(new Request('https://site.example/shop/reef-tee'), {
    ASSETS: { fetch: async () => new Response(shell) },
    RSP: { fetch: async () => Response.json({ ok: true, source: 'native', item: product }) },
  });
  const html = await response.text();
  assert.match(html, /document\.documentElement/, 'the native checkout script reads the page declared language');
  assert.match(html, /JSON\.stringify\(\{lang:lang\}\)/, 'the native checkout script can post a lang field');
  const script = html.match(/<script>([\s\S]*data-native-sku[\s\S]*?)<\/script>/);
  assert.ok(script);

  let click;
  const document = { documentElement: { lang: 'zh-Hant' }, addEventListener(type, handler) { if (type === 'click') click = handler; } };
  const button = {
    disabled: false,
    textContent: 'Buy now',
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; },
    getAttribute(name) { return name === 'data-native-sku' ? 'tee-sku' : (this.attrs[name] ?? null); },
    parentElement: { querySelector() { return null; } },
  };
  const calls = [];
  const browserFetch = async (url, init) => {
    if (url === '/api/cart') return Response.json({ lines: [] }); // cart read: empty, not an add/checkout call
    calls.push({ url, init });
    return url === '/api/cart/items' ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] }) : Response.json({ redirect_url: 'https://pay.example/session' });
  };
  const redirects = [];
  new Function('document', 'fetch', 'window', script[1])(document, browserFetch, { location: { assign(url) { redirects.push(url); } } });
  await click({ target: { closest(selector) { return selector === '[data-native-sku]' ? button : null; } } });

  assert.equal(calls[1].url, '/api/checkout');
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(calls[1].init.headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[1].init.body), { lang: 'zh-Hant' });
  assert.deepEqual(redirects, ['https://pay.example/session']);
});

test('an OUT_OF_STOCK native projection disables Buy now and its emitted handler makes no request', async () => {
  const { load } = emit('native-out-of-stock', ['--site-id', 'site-native', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }])]);
  const mod = await load();
  const outOfStock = { ...product, commerce: { ...product.commerce, available: 0, reserved: 2, status: 'OUT_OF_STOCK' } };
  const response = await mod.default.fetch(new Request('https://site.example/shop/reef-tee'), {
    ASSETS: { fetch: async () => new Response(shell) },
    RSP: { fetch: async () => Response.json({ ok: true, source: 'native', item: outOfStock }) },
  });
  const html = await response.text();
  // Truthful runtime state: an OUT_OF_STOCK inventory status is stated as sold out, not as generic unavailability.
  assert.match(html, /class="dc-native-buy" disabled>Sold out/);
  assert.doesNotMatch(html, /data-native-sku="tee-sku"/);
  const script = html.match(/<script>([\s\S]*data-native-sku[\s\S]*?)<\/script>/);
  let click;
  const document = { addEventListener(type, handler) { if (type === 'click') click = handler; } };
  let calls = 0;
  const disabled = { disabled: true, getAttribute() { return 'tee-sku'; }, parentElement: null };
  new Function('document', 'fetch', 'window', script[1])(document, async () => { calls++; throw new Error('disabled control must not fetch'); }, { location: { assign() {} } });
  await click({ target: { closest(selector) { return selector === '[data-native-sku]' ? disabled : null; } } });
  assert.equal(calls, 0);
});

test('an unavailable native projection stays a truthful native state and never falls into provider B', async () => {
  const { load } = emit('native-unavailable', ['--site-id', 'site-native', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }])]);
  const mod = await load();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('provider fallback is forbidden'); };
  try {
    const response = await mod.default.fetch(new Request('https://site.example/shop'), {
      ASSETS: { fetch: async () => new Response(shell) },
      RSP: { fetch: async () => Response.json({ ok: false, error: 'native_storefront_unavailable' }, { status: 503 }) },
    });
    const html = await response.text();
    assert.equal(response.status, 503);
    assert.match(html, /data-storefront-state="unavailable"/);
    assert.match(html, /NAV/);
    assert.match(html, /FOOT/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider source pins its rail in emitted SSR and browser bytes, while completion remains first', async () => {
  const emitted = emit('provider', ['--site-id', 'site-provider', '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'stripe' }])]);
  const bytes = await import('node:fs').then(({ readFileSync }) => readFileSync(emitted.out, 'utf8'));
  assert.match(bytes, /\/corals\/square-shop\/0\.11\.7\/square-shop\.js/);
  assert.match(bytes, /data-cart="1"/);
  assert.match(bytes, /data-payment-rail/);
  // The template source now ALSO carries the registry v0 channel string — it's the module src
  // renderGridPage adds next to an author's own coral div when the donor shell doesn't already
  // load square-shop (see the coral-preserving-mount tests below). That's a second, conditional
  // code path in the file, not a live reference for THIS shop: the shell this test's shop is
  // served against (`shell`, top of file) has no coral div at all, so its own served bytes never
  // reach that branch — checked on `html`, the actual served response, below.
  const mod = await emitted.load();
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    return Response.json({ items: [{ variation_id: 'stripe-tee', slug: 'reef-tee', name: 'Stripe Tee', display_price: 19, currency: 'USD' }] });
  };
  try {
    const env = { ASSETS: { fetch: async () => new Response(shell) } };
    const listing = await mod.default.fetch(new Request('https://site.example/shop'), env);
    const html = await listing.text();
    assert.match(html, /square-shop\/0\.11\.7\/square-shop\.js/);
    assert.match(html, /data-payment-rail="stripe"/);
    assert.doesNotMatch(html, /\/square-shop\/v0\//, 'this shop\'s shell has no coral div, so the SERVED page stays on the old compat pin, not the new v0 channel');
    assert.equal(calls[0].searchParams.get('payment_rail'), 'stripe');

    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      calls.push(url);
      return Response.json({ items: [] });
    };
    const unavailable = await mod.default.fetch(new Request('https://site.example/shop'), env);
    const unavailableHtml = await unavailable.text();
    assert.match(unavailableHtml, /square-shop\/0\.11\.7\/square-shop\.js/);
    assert.match(unavailableHtml, /data-payment-rail="stripe"/);
    assert.equal(calls[1].searchParams.get('payment_rail'), 'stripe');

    const complete = await mod.default.fetch(new Request('https://site.example/shop/complete?ref=receipt'), env);
    assert.equal(complete.status, 200);
    assert.match(await complete.text(), /Confirming your payment/);
    assert.equal(calls.length, 2, 'completion wins before a provider catalog request');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ── the owner's rule: the platform mounts INTO the author's page, never replaces it ────────
// Regression coverage for the 2026-09-03 production incident: renderGridPage used to
// `replaceMain()` unconditionally, discarding the entire author-built <main> (intro copy,
// category buttons, nav) the moment a provider shop rendered — live on a customer's /shop/.
// These shells carry BOTH an author intro section outside the coral AND the author's own
// [data-dynamic-coral="square-shop"] div with real localized attributes, mirroring the
// SHAPE of the evidence from that incident (an author-namespaced intro <section> and
// category <nav>, a CJK shop title, data-buy-label="購入" etc.).
//
// 🔴 The names here are a stand-in, and the shape is the part that has to be faithful: the
// customer's own class prefix and their Japanese brand name are what the incident actually
// carried, and neither belongs in a public repo. What the assertions below measure is that
// markup the PLATFORM did not author survives a coral mount — that is a property of the
// markup being foreign, not of whose it is. See scripts/publish-safety.sh in tile-lab.
const AUTHORED_SHELL = '<!doctype html><html lang="ja"><head><title>Shop</title></head><body>' +
  '<header>NAV</header><main class="rf-main">' +
  '<section class="nw-shop-intro"><h1>NORTHWIND ショップ</h1><p>作品紹介文</p></section>' +
  '<nav class="nw-shop-categories"><a href="#a">カテゴリA</a></nav>' +
  '<div data-dynamic-coral="square-shop" data-guild-id="g1" data-cart="header" data-detail-base="/shop" ' +
  'data-add-label="カートに追加" data-buy-label="購入" data-locale="ja-JP"></div>' +
  '</main><footer>FOOT</footer></body></html>';

// A page that DECLARES where its cart goes (`storefront-cart:` in its frontmatter, carried here as
// the descriptor's `cart`). Only a declared page moves: it gets that placement on the
// registry channel. A page that declares nothing keeps the pinned compatibility mount.
test('declared cart placement: a provider page with no coral div is mounted in that placement, on the channel', async () => {
  const served = async (name, descriptor) => {
    const { load } = emit(name, ['--site-id', 'site-cart', '--storefronts', JSON.stringify([descriptor])]);
    const mod = await load();
    const response = await mod.default.fetch(new Request('https://site.example/shop'), { ASSETS: { fetch: async () => new Response(shell) } });
    return response.text();
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ items: [{ variation_id: 'sq-tee', slug: 'reef-tee', name: 'Reef Tee', display_price: 19, currency: 'USD' }] });
  try {
    const base = { path: '/shop', source: 'provider', provider: 'square' };

    // 🔴 CONTROL: nothing declared → the mount this page has always had.
    const undeclared = await served('cart-undeclared', base);
    assert.match(undeclared, /data-cart="1">/);
    assert.match(undeclared, /square-shop\/0\.11\.7\/square-shop\.js/);
    assert.doesNotMatch(undeclared, /\/square-shop\/v0\//);

    for (const [cart, attr, layout] of [
      ['side', '1', 'class="dc-square-shop-layout"'],
      ['header', 'header', 'class="dc-square-shop-layout dc-square-shop-layout--hosted-cart"'],
      ['bottom', 'bottom', 'class="dc-square-shop-layout dc-square-shop-layout--bottom-cart"'],
    ]) {
      const html = await served(`cart-${cart}`, { ...base, cart });
      assert.ok(html.includes(`data-cart="${attr}">`), `${cart}: the mount carries data-cart="${attr}"`);
      assert.ok(html.includes(layout), `${cart}: the edge draws that layout`);
      assert.match(html, /<div class="dc-square-shop-cart"><\/div>/, `${cart}: the panel is in the edge render`);
      assert.equal((html.match(/data-dynamic-coral="square-shop"/g) || []).length, 1, `${cart}: one mount`);
      const scripts = html.match(/<script[^>]*\bsrc=["'][^"']*\/corals\/square-shop\/[^"']*["'][^>]*><\/script>/g) || [];
      assert.equal(scripts.length, 1, `${cart}: one module script`);
      assert.match(scripts[0], /\/corals\/square-shop\/v0\/square-shop\.js/, `${cart}: on the channel, not the 0.11.7 pin`);
      assert.match(html, /data-payment-rail="square"/);
      assert.match(html, /data-site-id="site-cart"/);
    }

    // Everything but the placement and the asset is the undeclared mount: `side` differs from it
    // in the script address alone.
    const side = await served('cart-side-again', { ...base, cart: 'side' });
    assert.equal(side.replace('/corals/square-shop/v0/square-shop.js', '/corals/square-shop/0.11.7/square-shop.js'), undeclared);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('declared cart placement: an author coral div on the page still wins over the declaration', async () => {
  const { load } = emit('cart-author-wins', ['--site-id', 'site-coral1', '--guild', 'g1', '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square', cart: 'bottom' }])]);
  const mod = await load();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ items: [{ variation_id: 'sq-tee', slug: 'reef-tee', name: 'Reef Tee', display_price: 19, currency: 'JPY' }] });
  try {
    const html = await (await mod.default.fetch(new Request('https://site.example/shop'), { ASSETS: { fetch: async () => new Response(AUTHORED_SHELL) } })).text();
    assert.match(html, /data-cart="header"/, 'the author\'s own placement is what is served');
    assert.doesNotMatch(html, /data-cart="bottom"/);
    assert.match(html, /layout--hosted-cart"/);
    assert.equal((html.match(/data-dynamic-coral="square-shop"/g) || []).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('declared cart placement: an unknown value is refused at emit; a native page does not carry one', () => {
  const bad = emitFailure('cart-bad', ['--site-id', 'site-cart', '--api', SHOP_API_BASE, '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square', cart: 'corner' }])]);
  assert.notEqual(bad.result.status, 0);
  assert.match(bad.result.stderr, /cart must be side, header or bottom, got "corner"/);

  // A native page has no cart panel to place: the emitted worker is the one emitted without it.
  const plain = emit('cart-native-plain', ['--site-id', 'site-native', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }])]);
  const withCart = emit('cart-native-declared', ['--site-id', 'site-native', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native', cart: 'bottom' }])]);
  const strip = (file) => readFileSync(file, 'utf8').replace(/"storefronts":"[^"]*"/g, '');
  assert.equal(strip(withCart.out), strip(plain.out));
});

// data-cart="bottom" is a cart mode on the edge too. Until the worker knew the value it drew this
// page as an instant shop — Buy buttons, no layout, no panel — and the coral then redrew it as a
// cart: a visible change of every button's label and of the page's shape on each load.
test('coral-preserving mount: data-cart="bottom" is drawn at the edge as a cart, with the panel under the grid', async () => {
  const { load } = emit('coral-bottom-cart', ['--site-id', 'site-coral1', '--guild', 'g1', '--shops', JSON.stringify([{ shopPath: '/shop', labels: {} }]), '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square' }])]);
  const mod = await load();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    return url.pathname === '/api/v2/shop/catalog'
      ? Response.json({ items: [{ variation_id: 'sq-tee', slug: 'reef-tee', name: 'Reef Tee', display_price: 19, currency: 'JPY' }] })
      : Response.json({ items: [] });
  };
  try {
    const shell = (cart) => AUTHORED_SHELL.replace('data-cart="header"', `data-cart="${cart}"`);
    const served = async (cart) => (await mod.default.fetch(new Request('https://site.example/shop'), { ASSETS: { fetch: async () => new Response(shell(cart)) } })).text();

    const bottom = await served('bottom');
    assert.match(bottom, /data-cart="bottom"/, 'the author attribute rides through');
    assert.match(bottom, /class="dc-square-shop-layout dc-square-shop-layout--bottom-cart"/);
    assert.match(bottom, /<div class="dc-square-shop-cart"><\/div>/, 'the panel the coral fills is in the edge render');
    assert.match(bottom, />カートに追加<\/button>/, 'a cart page offers Add');
    assert.doesNotMatch(bottom, />購入<\/button>/, 'and not the instant Buy');
    assert.doesNotMatch(bottom, /layout--hosted-cart"/);

    // 🔴 CONTROL: the two modes that existed before are drawn as they were.
    const header = await served('header');
    assert.match(header, /class="dc-square-shop-layout dc-square-shop-layout--hosted-cart"/);
    assert.doesNotMatch(header, /layout--bottom-cart"/);
    const sidebar = await served('1');
    assert.match(sidebar, /class="dc-square-shop-layout"/);
    // A value the worker does not know stays an instant shop.
    const unknown = await served('side');
    assert.doesNotMatch(unknown, /class="dc-square-shop-layout/);
    assert.match(unknown, />購入<\/button>/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('coral-preserving mount: author main survives, author attrs ride through, exactly one module script', async () => {
  const { load } = emit('coral-preserve', ['--site-id', 'site-coral1', '--guild', 'g1', '--shops', JSON.stringify([{ shopPath: '/shop', labels: {} }]), '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square' }])]);
  const mod = await load();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    return url.pathname === '/api/v2/shop/catalog'
      ? Response.json({ items: [{ variation_id: 'sq-tee', slug: 'reef-tee', name: 'Reef Tee', display_price: 19, currency: 'JPY' }] })
      : Response.json({ items: [] });
  };
  try {
    const env = { ASSETS: { fetch: async () => new Response(AUTHORED_SHELL) } };
    const response = await mod.default.fetch(new Request('https://site.example/shop'), env);
    const html = await response.text();
    assert.equal(response.status, 200);

    // The author's own <main> content — never touched by a whole-<main> replaceMain — survives.
    assert.match(html, /nw-shop-intro/, 'author intro section must survive');
    assert.match(html, /NORTHWIND ショップ/, 'author intro copy must survive');
    assert.match(html, /nw-shop-categories/, 'author category nav must survive');
    assert.match(html, /NAV/);
    assert.match(html, /FOOT/);

    // The author's own coral attributes ride through unmodified.
    assert.match(html, /data-buy-label="購入"/);
    assert.match(html, /data-add-label="カートに追加"/);
    assert.match(html, /data-detail-base="\/shop"/);
    assert.match(html, /data-cart="header"/);
    assert.match(html, /data-locale="ja-JP"/);

    // The rail is pinned onto that SAME div — one payment-rail attribute, one div.
    assert.match(html, /data-payment-rail="square"/);
    assert.equal((html.match(/data-dynamic-coral="square-shop"/g) || []).length, 1, 'exactly one coral div, not a second mounted alongside it');

    // The donor shell never loaded square-shop.js, so exactly one module script is added, on the
    // registry's OTA channel — never a version pin.
    const scriptMatches = html.match(/<script[^>]*\bsrc=["'][^"']*\/corals\/square-shop\/[^"']*["'][^>]*><\/script>/g) || [];
    assert.equal(scriptMatches.length, 1, 'exactly one square-shop module script');
    assert.match(scriptMatches[0], /\/corals\/square-shop\/v0\/square-shop\.js/);
    assert.doesNotMatch(html, /square-shop\/0\.11\.7\/square-shop\.js/, 'no hardcoded version pin when preserving an author coral');

    // The SSR grid landed INSIDE the coral div (so square-shop.js hydrates it), not as a
    // second mount and not dropped on the floor.
    assert.match(html, /data-dynamic-coral="square-shop"[^>]*>[\s\S]*?Reef Tee[\s\S]*?<\/div>/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('coral-preserving mount: an already-loaded square-shop module is not duplicated', async () => {
  const { load } = emit('coral-preserve-existing-script', ['--site-id', 'site-coral2', '--guild', 'g1', '--shops', JSON.stringify([{ shopPath: '/shop', labels: {} }]), '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square' }])]);
  const mod = await load();
  const shellWithScript = AUTHORED_SHELL.replace('</main>', '<script type="module" src="/corals/square-shop/0.11.10/square-shop.js"></script></main>');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ items: [{ variation_id: 'sq-tee', slug: 'reef-tee', name: 'Reef Tee', display_price: 19, currency: 'JPY' }] });
  try {
    const env = { ASSETS: { fetch: async () => new Response(shellWithScript) } };
    const response = await mod.default.fetch(new Request('https://site.example/shop'), env);
    const html = await response.text();
    const scriptMatches = html.match(/<script[^>]*\bsrc=["'][^"']*\/corals\/square-shop\/[^"']*["'][^>]*><\/script>/g) || [];
    assert.equal(scriptMatches.length, 1, 'the donor already loaded square-shop.js — no second script added');
    assert.match(scriptMatches[0], /0\.11\.10/, 'the author\'s own pinned version is left exactly as they authored it');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('coral-preserving mount: identity is added only when the author markup lacks it, never overridden', async () => {
  const { load } = emit('coral-preserve-identity', ['--site-id', 'site-coral3', '--guild', 'g-baked', '--shops', JSON.stringify([{ shopPath: '/shop', labels: {} }]), '--storefronts', JSON.stringify([{ path: '/shop', source: 'provider', provider: 'square' }])]);
  const mod = await load();
  // The author's own div already names a DIFFERENT guild — an authored fact, not the platform's
  // to overwrite.
  const shellOwnGuild = '<!doctype html><html><head></head><body><main>' +
    '<div data-dynamic-coral="square-shop" data-guild-id="author-own-guild" data-cart="1"></div>' +
    '</main></body></html>';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ items: [] });
  try {
    const env = { ASSETS: { fetch: async () => new Response(shellOwnGuild) } };
    const response = await mod.default.fetch(new Request('https://site.example/shop'), env);
    const html = await response.text();
    assert.match(html, /data-guild-id="author-own-guild"/);
    assert.equal((html.match(/data-guild-id=/g) || []).length, 1, 'the author\'s own guild id is never overridden or duplicated');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ── native: unchanged today, and flagged rather than silently declared "done" ──────────────
// 🔴 Native has no author-authored coral div anywhere in sitetile (see shop-function-template.js
// nativeUnavailable()'s note), so it has nothing to key a coral-preserving mount off of — this
// documents that it is UNCHANGED by this fix, not that it was addressed by it.
test('native path analogue: still replaces the whole <main>, even with extra author content (known gap, see 🔴)', async () => {
  const { load } = emit('native-analogue', ['--site-id', 'site-native-analogue', '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }])]);
  const mod = await load();
  const nativeShellWithIntro = '<!doctype html><html><head></head><body><header>NAV</header><main>' +
    '<section class="nw-shop-intro"><h1>Intro that native still drops today</h1></section>' +
    '</main><footer>FOOT</footer></body></html>';
  const response = await mod.default.fetch(new Request('https://site.example/shop'), {
    ASSETS: { fetch: async () => new Response(nativeShellWithIntro) },
    RSP: { fetch: async () => Response.json({ ok: true, source: 'native', items: [product] }) },
  });
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /NAV/);
  assert.match(html, /FOOT/);
  assert.doesNotMatch(html, /Intro that native still drops today/, 'known gap — native still replaces the whole <main>, unlike the provider path above');
});

// ── native storefront locale: the site's own donor shell declares the language ─────────────
// The platform-authored native strings used to be English literals inside the render helpers and
// native money used to fall back to `shop.locale || 'en-US'`. Both are resolved from the donor
// shell now, through the SAME localeFromHint/shellLang pair the site-owned buyer pages use.
//
// 🔴 `--shops` locale below is deliberately the WRONG answer ('en-US' against a zh-Hant shell).
// Without that, a green run could still be explained by the old build-metadata fallback.
const ZH_SHELL = '<!doctype html><html lang="zh-Hant" data-theme="reef"><head><title>商店</title></head><body><header>NAV</header><main>GRID</main><footer>FOOT</footer></body></html>';
const JA_SHELL = '<!doctype html><html lang="ja-JP" data-theme="jade"><head><title>ショップ</title></head><body><header>NAV</header><main>GRID</main><footer>FOOT</footer></body></html>';
const MISLEADING_BUILD_LOCALE = JSON.stringify([{ shopPath: '/shop', locale: 'en-US' }]);
const jpyProduct = { ...product, commerce: { ...product.commerce, currency: 'JPY', unit_price: 1900 } };

// One place that emits a native shop, serves a chosen shell and answers the projection however a
// case needs it — the existing per-test inline env, factored only for the cases added below.
async function serveNative(name, { shell: donor, path = '/shop', projection, shops }) {
  const { load } = emit(name, [
    '--site-id', 'site-native-locale',
    ...(shops ? ['--shops', shops] : []),
    '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }]),
  ]);
  const mod = await load();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('a native failure must never reach provider B'); };
  try {
    const response = await mod.default.fetch(new Request('https://site.example' + path), {
      ASSETS: { fetch: async () => (donor === null ? new Response('missing', { status: 404 }) : new Response(donor)) },
      RSP: { fetch: async (request) => projection(new URL(request.url)) },
    });
    return { status: response.status, html: await response.text() };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const nativeOk = (body) => async (url) => Response.json(url.searchParams.has('slug') ? { ok: true, source: 'native', item: body } : { ok: true, source: 'native', items: [body] });

test('a zh-Hant donor shell renders every native platform string in zh-TW, inside the site shell', async () => {
  const grid = await serveNative('native-zh-grid', { shell: ZH_SHELL, projection: nativeOk(product), shops: MISLEADING_BUILD_LOCALE });
  assert.equal(grid.status, 200);
  assert.match(grid.html, /立即購買/, 'the Buy control is the site language, not the platform default');
  assert.doesNotMatch(grid.html, /Buy now/);
  // The owner's shell survives the composition exactly as before.
  assert.match(grid.html, /NAV/);
  assert.match(grid.html, /FOOT/);
  assert.match(grid.html, /data-theme="reef"/);
  assert.match(grid.html, /lang="zh-Hant"/);
  // Product copy is the SITE's bytes and is not translated, localized or otherwise touched.
  assert.match(grid.html, /Reef Tee/);

  const detail = await serveNative('native-zh-detail', { shell: ZH_SHELL, path: '/shop/reef-tee', projection: nativeOk(product), shops: MISLEADING_BUILD_LOCALE });
  assert.equal(detail.status, 200);
  assert.match(detail.html, />商店<\/a>/, 'the back link label is platform copy and follows the shell');
  assert.match(detail.html, /立即購買/);
  assert.match(detail.html, /Reef Tee/);
  assert.match(detail.html, /Repo-backed copy/, 'owner description rides through untouched');

  const empty = await serveNative('native-zh-empty', { shell: ZH_SHELL, projection: async () => Response.json({ ok: true, source: 'native', items: [] }), shops: MISLEADING_BUILD_LOCALE });
  assert.equal(empty.status, 200);
  assert.match(empty.html, /目前沒有可購買的商品。/);
  assert.doesNotMatch(empty.html, /No products are available/);

  const soldOut = await serveNative('native-zh-sold-out', {
    shell: ZH_SHELL, path: '/shop/reef-tee', shops: MISLEADING_BUILD_LOCALE,
    projection: nativeOk({ ...product, commerce: { ...product.commerce, available: 0, status: 'OUT_OF_STOCK' } }),
  });
  // Truthful runtime state: OUT_OF_STOCK is stated as sold out (已售完); the generic 無法購買 stays for non-stock causes.
  assert.match(soldOut.html, /class="dc-native-buy" disabled>已售完/);
  assert.doesNotMatch(soldOut.html, />Unavailable</);

  const notFound = await serveNative('native-zh-not-found', {
    shell: ZH_SHELL, path: '/shop/nope', shops: MISLEADING_BUILD_LOCALE,
    projection: async () => Response.json({ ok: false, error: 'not_found' }, { status: 404 }),
  });
  assert.equal(notFound.status, 404);
  assert.match(notFound.html, /data-storefront-state="not-found"/);
  assert.match(notFound.html, /找不到這個商品/);
  assert.doesNotMatch(notFound.html, /Product not found/);
  assert.match(notFound.html, /NAV/);

  const unavailable = await serveNative('native-zh-unavailable', {
    shell: ZH_SHELL, shops: MISLEADING_BUILD_LOCALE,
    projection: async () => Response.json({ ok: false, error: 'native_storefront_unavailable' }, { status: 503 }),
  });
  assert.equal(unavailable.status, 503, 'an unavailable projection stays non-success');
  assert.match(unavailable.html, /data-storefront-state="unavailable"/);
  assert.match(unavailable.html, /無法顯示商店/);
  assert.match(unavailable.html, /請稍後再試。/);
  assert.doesNotMatch(unavailable.html, /Storefront unavailable/);
  assert.match(unavailable.html, /NAV/, 'the localized unavailable state stays INSIDE the site shell');
  assert.match(unavailable.html, /FOOT/);
});

// CONTROL — without this the test above is satisfied by a worker that simply hard-codes zh-TW.
test('CONTROL: a ja-JP donor shell renders the same native strings in Japanese', async () => {
  const grid = await serveNative('native-ja-grid', { shell: JA_SHELL, projection: nativeOk(product) });
  assert.match(grid.html, /今すぐ購入/);
  assert.doesNotMatch(grid.html, /立即購買/);
  assert.doesNotMatch(grid.html, /Buy now/);

  const unavailable = await serveNative('native-ja-unavailable', {
    shell: JA_SHELL,
    projection: async () => Response.json({ ok: false }, { status: 503 }),
  });
  assert.equal(unavailable.status, 503);
  assert.match(unavailable.html, /ショップを表示できません/);
  assert.match(unavailable.html, /data-theme="jade"/);
});

// CONTROL — the shell with no lang at all is the one every pre-existing test above uses, so this
// pins that the default did not move while the resolver was added.
test('CONTROL: a shell that declares no language keeps the English native copy', async () => {
  const grid = await serveNative('native-nolang-grid', { shell, projection: nativeOk(product) });
  assert.match(grid.html, />Buy now</);
  const unavailable = await serveNative('native-nolang-unavailable', { shell, projection: async () => Response.json({ ok: false }, { status: 503 }) });
  assert.match(unavailable.html, /<h1>Storefront unavailable<\/h1><p>Please try again later\.<\/p>/);
});

// No donor shell at all: there is no site-declared language to read AND nothing of the site's to
// compose into, so this stays the bare honest 503 it already was rather than becoming a
// platform-authored page that looks like the site.
test('a missing donor shell keeps the bare non-success document, not a fabricated site page', async () => {
  for (const [name, path] of [['grid', '/shop'], ['detail', '/shop/reef-tee']]) {
    const page = await serveNative('native-no-shell-' + name, { shell: null, path, projection: nativeOk(product) });
    assert.equal(page.status, 503, name);
    assert.equal(page.html, '<!doctype html><main><section data-storefront-source="native" data-storefront-state="unavailable"><h1>Storefront unavailable</h1><p>Please try again later.</p></section></main>', name);
    assert.doesNotMatch(page.html, /<header|<nav|<footer|data-theme/, name + ': nothing here may pretend to be the site');
  }
});

test('native prices format in the shell locale while the minor amount and currency are unchanged', async () => {
  const zh = await serveNative('native-price-zh', { shell: ZH_SHELL, path: '/shop/reef-tee', projection: nativeOk(jpyProduct), shops: MISLEADING_BUILD_LOCALE });
  const ja = await serveNative('native-price-ja', { shell: JA_SHELL, path: '/shop/reef-tee', projection: nativeOk(jpyProduct) });
  const zhPrice = formatMoney({ minor: 1900, currency: 'JPY', locale: 'zh-TW' });
  const jaPrice = formatMoney({ minor: 1900, currency: 'JPY', locale: 'ja-JP' });
  assert.notEqual(zhPrice, jaPrice, 'the chosen currency must actually discriminate the two locales');
  assert.ok(zh.html.includes('<p>' + zhPrice + '</p>'), 'zh-TW shell renders the zh-TW form, got: ' + zh.html.match(/<p>[^<]*1,?900[^<]*<\/p>/));
  assert.ok(ja.html.includes('<p>' + jaPrice + '</p>'), 'ja-JP shell renders the ja-JP form');
  // Same underlying RSP facts on both pages — presentation moved, the money did not.
  for (const page of [zh, ja]) assert.match(page.html, /1,900/);
});

// ── native checkout: a deterministic conflict is not a retryable transport failure ─────────
// RSP refuses a second concurrent attempt with 409 {error:"checkout_attempt_conflict"} and hands
// back no recovery locator, so this is the one failure the page can name — and the one whose
// control must not invite an immediately futile repeat.
function driveNativeCheckout(html, respond, { lang = '' } = {}) {
  const script = html.match(/<script>([\s\S]*data-native-sku[\s\S]*?)<\/script>/);
  assert.ok(script, 'the emitted native page must carry its checkout behavior');
  let click;
  const document = { documentElement: { lang }, addEventListener(type, handler) { if (type === 'click') click = handler; } };
  const status = { textContent: '', attrs: {}, setAttribute(name, value) { this.attrs[name] = String(value); }, removeAttribute(name) { delete this.attrs[name]; }, getAttribute(name) { return this.attrs[name] ?? null; } };
  const button = {
    disabled: false,
    textContent: 'Buy now',
    attrs: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; },
    getAttribute(name) { return name === 'data-native-sku' ? 'tee-sku' : (this.attrs[name] ?? null); },
    parentElement: { querySelector(selector) { return selector === '[data-native-status]' ? status : null; } },
  };
  const calls = [];
  const redirects = [];
  new Function('document', 'fetch', 'window', script[1])(
    document,
    async (url, init) => { if (url === '/api/cart') return Response.json({ lines: [] }); calls.push({ url, init }); return respond(url, init); },
    { location: { assign(url) { redirects.push(url); } } },
  );
  return {
    button, status, calls, redirects,
    click: () => click({ target: { closest: (selector) => (selector === '[data-native-sku]' ? button : null) } }),
    countOf: (path) => calls.filter((call) => call.url === path).length,
  };
}

const conflictResponder = async (url) => (url === '/api/cart/items'
  ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] })
  : Response.json({ error: 'checkout_attempt_conflict' }, { status: 409 }));

test('an exact checkout_attempt_conflict says a checkout is already running, in the shell language', async () => {
  const { html } = await serveNative('native-conflict-zh', { shell: ZH_SHELL, path: '/shop/reef-tee', projection: nativeOk(product), shops: MISLEADING_BUILD_LOCALE });
  const ui = driveNativeCheckout(html, conflictResponder, { lang: 'zh-Hant' });
  await ui.click();

  assert.equal(ui.status.textContent, '已經有一筆結帳正在進行中，現在無法再開始新的結帳。');
  assert.doesNotMatch(ui.status.textContent, /再試/, 'a deterministic conflict must not promise that trying again works');
  assert.equal(ui.redirects.length, 0);
  // The request pair itself is untouched — this change is interpretation, not checkout semantics.
  assert.deepEqual(ui.calls.map((call) => call.url), ['/api/cart/items', '/api/checkout']);
});

test('CONTROL: the same conflict on an English shell says it in English', async () => {
  const { html } = await serveNative('native-conflict-en', { shell, path: '/shop/reef-tee', projection: nativeOk(product) });
  const ui = driveNativeCheckout(html, conflictResponder);
  await ui.click();
  assert.equal(ui.status.textContent, 'A checkout is already in progress. Another one cannot be started right now.');
  assert.doesNotMatch(ui.status.textContent, /try again/i);
});

test('after a checkout_attempt_conflict the visible control makes ZERO new cart or checkout calls', async () => {
  const { html } = await serveNative('native-conflict-second-interaction', { shell: ZH_SHELL, path: '/shop/reef-tee', projection: nativeOk(product), shops: MISLEADING_BUILD_LOCALE });
  const ui = driveNativeCheckout(html, conflictResponder, { lang: 'zh-Hant' });
  await ui.click();
  assert.equal(ui.countOf('/api/cart/items'), 1);
  assert.equal(ui.countOf('/api/checkout'), 1);
  assert.equal(ui.button.disabled, true, 'the control that can only repeat the refused operation stays disabled');

  // Drive the page a second time exactly as a buyer would against the control still on screen.
  await ui.click();
  assert.equal(ui.countOf('/api/cart/items'), 1, 'zero NEW /api/cart/items calls after the conflict');
  assert.equal(ui.countOf('/api/checkout'), 1, 'zero NEW /api/checkout calls after the conflict');
  assert.equal(ui.calls.length, 2, 'and no other request was invented as a recovery attempt');
});

test('everything that is not the exact conflict stays the generic localized failure', async () => {
  const { html } = await serveNative('native-generic-failures', { shell: ZH_SHELL, path: '/shop/reef-tee', projection: nativeOk(product), shops: MISLEADING_BUILD_LOCALE });
  const cartOk = async () => Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] });
  const cases = {
    'a different 409': async (url) => (url === '/api/cart/items' ? cartOk() : Response.json({ error: 'cart_empty' }, { status: 409 })),
    'a 5xx': async (url) => (url === '/api/cart/items' ? cartOk() : Response.json({ error: 'internal' }, { status: 500 })),
    'a malformed body': async (url) => (url === '/api/cart/items' ? cartOk() : new Response('not json', { status: 409, headers: { 'content-type': 'text/plain' } })),
    'a dead network': async (url) => { if (url === '/api/cart/items') return cartOk(); throw new TypeError('network down'); },
    'a failed cart add': async () => Response.json({ error: 'nope' }, { status: 400 }),
  };
  for (const [name, respond] of Object.entries(cases)) {
    const ui = driveNativeCheckout(html, respond, { lang: 'zh-Hant' });
    await ui.click();
    assert.equal(ui.status.textContent, '無法開始結帳，請再試一次。', name);
    assert.doesNotMatch(ui.status.textContent, /結帳正在進行中/, name + ' must not invent the conflict cause');
    assert.equal(ui.button.disabled, false, name + ': an unknown failure may still be retried');
    assert.equal(ui.redirects.length, 0, name);
  }
});

const currencyRefusalBody = {
  error: 'ecpay supports TWD only', currency: 'USD', code: 'rail_currency_unsupported', rail: 'ecpay', supported: ['TWD'],
};
const currencyRefusalResponder = async (url) => (url === '/api/cart/items'
  ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] })
  : Response.json(currencyRefusalBody, { status: 409 }));
const CURRENCY_REFUSAL_SHELLS = {
  'en-US': { shell: shell.replace('<html ', '<html lang="en-US" '), refused: "This item can't be paid for with this site's payment method.", buy: 'Buy now' },
  'ja-JP': { shell: JA_SHELL, refused: 'この商品は、このサイトの支払い方法では購入できません。', buy: '今すぐ購入' },
  'zh-TW': { shell: ZH_SHELL, refused: '這個商品目前無法用本站的付款方式結帳。', buy: '立即購買' },
  'zh-CN': { shell: ZH_SHELL.replace('lang="zh-Hant"', 'lang="zh-CN"'), refused: '这个商品目前无法使用本站的付款方式结账。', buy: '立即购买' },
};

for (const [locale, copy] of Object.entries(CURRENCY_REFUSAL_SHELLS)) {
  test(`a 409 rail_currency_unsupported shows the currency refusal with error tone and disables Buy in ${locale}, grid and detail`, async () => {
    for (const [name, path] of [['grid', '/shop'], ['detail', '/shop/' + product.slug]]) {
      const { html } = await serveNative(`native-currency-refused-${locale}-${name}`, { shell: copy.shell, path, projection: nativeOk(product) });
      const ui = driveNativeCheckout(html, currencyRefusalResponder, { lang: locale });
      ui.button.textContent = copy.buy;
      await ui.click();

      assert.equal(ui.status.textContent, copy.refused, name);
      assert.equal(ui.status.getAttribute('data-ejecta-status-tone'), 'error', name);
      assert.equal(ui.button.disabled, true, name);
      assert.equal(ui.button.getAttribute('aria-busy'), null, name);
      assert.equal(ui.button.textContent, copy.buy, name);
      assert.equal(ui.redirects.length, 0, name);
      assert.deepEqual(ui.calls.map((call) => call.url), ['/api/cart/items', '/api/checkout'], name);

      await ui.click();
      assert.equal(ui.calls.length, 2, name + ': no new requests after the refusal');
      assert.equal(ui.status.textContent, copy.refused, name);
      assert.equal(ui.status.getAttribute('data-ejecta-status-tone'), 'error', name);
    }
  });
}

test('the legacy currency refusal without code stays generic and retryable', async () => {
  const { html } = await serveNative('native-currency-legacy', { shell: ZH_SHELL, projection: nativeOk(product) });
  const ui = driveNativeCheckout(html, async (url) => (url === '/api/cart/items'
    ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] })
    : Response.json({ error: 'ecpay supports TWD only', currency: 'USD' }, { status: 409 })), { lang: 'zh-Hant' });
  await ui.click();

  assert.equal(ui.status.textContent, '無法開始結帳，請再試一次。');
  assert.equal(ui.status.getAttribute('data-ejecta-status-tone'), 'error');
  assert.equal(ui.button.disabled, false);
  assert.equal(ui.redirects.length, 0);
});

test('only HTTP 409 with the exact currency refusal code names the currency failure', async () => {
  const { html } = await serveNative('native-currency-exact-pair', { shell, projection: nativeOk(product) });
  const cases = [
    ['a 400 with the code', 400, currencyRefusalBody],
    ['a 500 with the code', 500, currencyRefusalBody],
    ['a 409 with another code', 409, { ...currencyRefusalBody, code: 'unknown' }],
    ['a 409 with a non-string code', 409, { ...currencyRefusalBody, code: ['rail_currency_unsupported'] }],
    ['a 409 naming only error', 409, { error: 'rail_currency_unsupported' }],
  ];
  for (const [name, status, body] of cases) {
    const ui = driveNativeCheckout(html, async (url) => (url === '/api/cart/items'
      ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] })
      : Response.json(body, { status })));
    await ui.click();

    assert.equal(ui.status.textContent, 'Unable to start checkout. Please try again.', name);
    assert.equal(ui.status.getAttribute('data-ejecta-status-tone'), 'error', name);
    assert.equal(ui.button.disabled, false, name);
    assert.equal(ui.redirects.length, 0, name);
  }
});

// A failure line is failure feedback: it carries the error tone the renderer base layer styles
// (see the runtime-presentation contract), the exact conflict included. The tone and the text
// travel together — a new attempt clears both before the control goes busy — and success sets none.
test('a generic native-buy failure and the exact conflict both carry the error tone', async () => {
  const { html } = await serveNative('native-failure-tone', { shell: ZH_SHELL, path: '/shop/reef-tee', projection: nativeOk(product), shops: MISLEADING_BUILD_LOCALE });
  const generic = driveNativeCheckout(html, async (url) => (url === '/api/cart/items'
    ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] })
    : Response.json({ error: 'internal' }, { status: 500 })), { lang: 'zh-Hant' });
  await generic.click();
  assert.equal(generic.status.textContent, '無法開始結帳，請再試一次。');
  assert.equal(generic.status.getAttribute('data-ejecta-status-tone'), 'error');

  const conflict = driveNativeCheckout(html, conflictResponder, { lang: 'zh-Hant' });
  await conflict.click();
  assert.equal(conflict.status.textContent, '已經有一筆結帳正在進行中，現在無法再開始新的結帳。');
  assert.equal(conflict.status.getAttribute('data-ejecta-status-tone'), 'error');
});

test('a retry after a failure clears the failure text and its tone while the new attempt is in flight', async () => {
  const { html } = await serveNative('native-failure-retry', { shell: ZH_SHELL, path: '/shop/reef-tee', projection: nativeOk(product), shops: MISLEADING_BUILD_LOCALE });
  const gate = deferred();
  let attempt = 0;
  const ui = driveNativeCheckout(html, async (url) => {
    if (url === '/api/cart/items') return Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] });
    attempt += 1;
    if (attempt === 1) return Response.json({ error: 'internal' }, { status: 500 });
    await gate.promise;
    return Response.json({ redirect_url: 'https://pay.example/retry' });
  }, { lang: 'zh-Hant' });
  await ui.click();
  assert.equal(ui.status.getAttribute('data-ejecta-status-tone'), 'error');
  assert.equal(ui.status.textContent, '無法開始結帳，請再試一次。');

  const second = ui.click();
  assert.equal(ui.button.disabled, true);
  assert.equal(ui.status.textContent, '', 'the stale failure text is gone while busy');
  assert.equal(ui.status.getAttribute('data-ejecta-status-tone'), null, 'and so is its tone');
  gate.resolve();
  await second;
  assert.deepEqual(ui.redirects, ['https://pay.example/retry']);
});

test('CONTROL: a successful native checkout sets no tone', async () => {
  const { html } = await serveNative('native-success-no-tone', { shell, path: '/shop/reef-tee', projection: nativeOk(product) });
  const ui = driveNativeCheckout(html, async (url) => (url === '/api/cart/items' ? Response.json({ lines: [] }) : Response.json({ redirect_url: 'https://pay.example/s' })));
  await ui.click();
  assert.deepEqual(ui.redirects, ['https://pay.example/s']);
  assert.equal(ui.status.textContent, '');
  assert.equal(ui.status.getAttribute('data-ejecta-status-tone'), null);
});

// ── native buy: in-flight state and truthful sold-out ────────────────────────────────────────────
// Truthful runtime state: while the cart/checkout requests pend the control says so
// (aria-busy + a localized label); every exit path restores both except the documented 409.
function deferred() { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; }

test('while the cart and checkout requests pend the Buy control is aria-busy with a localized in-flight label', async () => {
  for (const [name, donor, lang, busy, idle] of [['zh', ZH_SHELL, 'zh-Hant', '處理中…', '立即購買'], ['ja', JA_SHELL, 'ja-JP', '処理中…', '今すぐ購入'], ['en', shell, '', 'Processing…', 'Buy now']]) {
    const { html } = await serveNative('native-busy-' + name, { shell: donor, path: '/shop/reef-tee', projection: nativeOk(product), shops: MISLEADING_BUILD_LOCALE });
    const gate = deferred();
    const ui = driveNativeCheckout(html, async (url) => {
      await gate.promise;
      return url === '/api/cart/items' ? Response.json({ lines: [] }) : Response.json({ error: 'internal' }, { status: 500 });
    }, { lang });
    ui.button.textContent = idle;
    const clicked = ui.click();
    assert.equal(ui.button.disabled, true, name);
    assert.equal(ui.button.attrs['aria-busy'], 'true', name + ': aria-busy while pending');
    assert.equal(ui.button.textContent, busy, name + ': localized in-flight label');
    gate.resolve();
    await clicked;
    assert.equal(ui.button.attrs['aria-busy'], undefined, name + ': aria-busy restored on failure');
    assert.equal(ui.button.textContent, idle, name + ': label restored on failure');
    assert.equal(ui.button.disabled, false, name + ': a generic failure re-enables');
  }
});

test('a successful checkout leaves the control busy while the browser navigates away', async () => {
  const { html } = await serveNative('native-busy-success', { shell, path: '/shop/reef-tee', projection: nativeOk(product) });
  const ui = driveNativeCheckout(html, async (url) => (url === '/api/cart/items' ? Response.json({ lines: [] }) : Response.json({ redirect_url: 'https://pay.example/s' })));
  await ui.click();
  assert.deepEqual(ui.redirects, ['https://pay.example/s']);
  assert.equal(ui.button.attrs['aria-busy'], 'true');
  assert.equal(ui.button.disabled, true);
});

test('the documented 409 conflict stays disabled but drops aria-busy and restores the label', async () => {
  const { html } = await serveNative('native-busy-conflict', { shell, path: '/shop/reef-tee', projection: nativeOk(product) });
  const ui = driveNativeCheckout(html, conflictResponder);
  ui.button.textContent = 'Buy now';
  await ui.click();
  assert.equal(ui.button.disabled, true);
  assert.equal(ui.button.attrs['aria-busy'], undefined);
  assert.equal(ui.button.textContent, 'Buy now');
});

test('a dead network mid-checkout restores aria-busy, label and enabled state', async () => {
  const { html } = await serveNative('native-busy-network', { shell, path: '/shop/reef-tee', projection: nativeOk(product) });
  const ui = driveNativeCheckout(html, async () => { throw new TypeError('network down'); });
  ui.button.textContent = 'Buy now';
  await ui.click();
  assert.equal(ui.button.disabled, false);
  assert.equal(ui.button.attrs['aria-busy'], undefined);
  assert.equal(ui.button.textContent, 'Buy now');
});

test('sold out is driven by the OUT_OF_STOCK inventory status, in the grid and the detail, in every locale', async () => {
  const oos = { ...product, commerce: { ...product.commerce, available: 0, status: 'OUT_OF_STOCK' } };
  for (const [donor, sold, generic] of [[ZH_SHELL, '已售完', '無法購買'], [JA_SHELL, '売り切れ', 'ご購入いただけません'], [shell, 'Sold out', 'Unavailable']]) {
    for (const path of ['/shop', '/shop/reef-tee']) {
      const r = await serveNative('native-oos-' + sold + path.length, { shell: donor, path, projection: nativeOk(oos), shops: MISLEADING_BUILD_LOCALE });
      assert.ok(r.html.includes(`class="dc-native-buy" disabled>${sold}<`), `${path}: ${sold}`);
      assert.ok(!r.html.includes(`>${generic}<`), `${path}: not the generic copy`);
    }
  }
});

test('an unavailable native item that is NOT OUT_OF_STOCK keeps the generic unavailability copy', async () => {
  // Tracked inventory reporting IN_STOCK with zero available: not an RSP OUT_OF_STOCK status.
  const zeroLeft = { ...product, commerce: { ...product.commerce, available: 0, status: 'IN_STOCK' } };
  const r = await serveNative('native-generic-unavailable', { shell: ZH_SHELL, path: '/shop/reef-tee', projection: nativeOk(zeroLeft), shops: MISLEADING_BUILD_LOCALE });
  assert.match(r.html, /class="dc-native-buy" disabled>無法購買/);
  assert.doesNotMatch(r.html, /已售完/);
});

// ── preview checkout presentation ───────────────────────────────────────────────────────────
// RSP adds a top-level `preview_checkout` to the native projection only for the Site's own
// preview host. "live_refused" means every checkout there is refused, so Buy renders disabled with
// the reason on the status node; "test" gets one neutral notice line. No field is today's page.
const withPreview = (mode, body) => async (url) => Response.json(url.searchParams.has('slug')
  ? { ok: true, source: 'native', item: body, preview_checkout: mode }
  : { ok: true, source: 'native', items: [body], preview_checkout: mode });
const PREVIEW_SHELLS = {
  'en-US': { shell, refused: "This is a preview. It can't take real payments, so purchases open when the site goes live.", notice: 'Preview — checkout runs in test mode; no real money moves.', buy: 'Buy now' },
  'ja-JP': { shell: JA_SHELL, refused: 'これはプレビューです。実際のお支払いは受け付けられないため、サイトの公開後にご購入いただけます。', notice: 'プレビュー：決済はテストモードで動作し、実際に請求されることはありません。', buy: '今すぐ購入' },
  'zh-TW': { shell: ZH_SHELL, refused: '這是預覽，無法收取真實款項；網站上線後才能購買。', notice: '預覽：結帳為測試模式，不會實際扣款。', buy: '立即購買' },
  'zh-CN': { shell: ZH_SHELL.replace('lang="zh-Hant"', 'lang="zh-CN"'), refused: '这是预览，无法收取真实款项；网站上线后才能购买。', notice: '预览：结账为测试模式，不会实际扣款。', buy: '立即购买' },
};

for (const [locale, copy] of Object.entries(PREVIEW_SHELLS)) {
  test(`preview live_refused renders a disabled Buy and the error-toned refusal line in ${locale}, grid and detail`, async () => {
    for (const [name, path] of [['grid', '/shop'], ['detail', '/shop/reef-tee']]) {
      const page = await serveNative(`native-preview-refused-${locale}-${name}`, { shell: copy.shell, path, projection: withPreview('live_refused', product) });
      assert.equal(page.status, 200);
      assert.ok(page.html.includes(`<button type="button" class="dc-native-buy" disabled>${copy.buy}</button>`), `${locale} ${name}: disabled Buy`);
      assert.doesNotMatch(page.html, /data-native-sku="tee-sku"/, `${locale} ${name}: no actionable control`);
      assert.ok(page.html.includes(`<p data-native-status role="status" class="st-runtime-status" data-ejecta-status-tone="error">${copy.refused}</p>`), `${locale} ${name}: refusal line with error tone`);
      assert.doesNotMatch(page.html.split('<script>')[0], /try again|再試|もう一度|再试/i, `${locale} ${name}: no retry promise`);
    }
  });

  test(`preview test mode renders one neutral notice and a live Buy in ${locale}, grid and detail`, async () => {
    for (const [name, path] of [['grid', '/shop'], ['detail', '/shop/reef-tee']]) {
      const page = await serveNative(`native-preview-test-${locale}-${name}`, { shell: copy.shell, path, projection: withPreview('test', product) });
      assert.equal(page.status, 200);
      assert.equal(page.html.split(`<p class="st-runtime-status">${copy.notice}</p>`).length, 2, `${locale} ${name}: exactly one notice line`);
      assert.match(page.html, /data-native-sku="tee-sku"/, `${locale} ${name}: Buy stays actionable`);
      assert.doesNotMatch(page.html.split('<script>')[0], /data-ejecta-status-tone/, `${locale} ${name}: the notice is neutral`);
    }
  });
}

test('a sold-out item on a live_refused preview keeps its own unavailable label and no refusal line', async () => {
  const soldOut = { ...product, commerce: { ...product.commerce, available: 0, status: 'OUT_OF_STOCK' } };
  const page = await serveNative('native-preview-refused-sold-out', { shell, path: '/shop/reef-tee', projection: withPreview('live_refused', soldOut) });
  assert.match(page.html, /class="dc-native-buy" disabled>Sold out</);
  assert.doesNotMatch(page.html.split('<script>')[0], /This is a preview/);
});

const previewRefusalResponder = async (url) => (url === '/api/cart/items'
  ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] })
  : Response.json({ error: 'preview_checkout_live_mode', checkout_available: false, reason: 'preview_checkout_live_mode' }, { status: 409 }));

for (const [locale, copy] of Object.entries(PREVIEW_SHELLS)) {
  test(`a 409 preview_checkout_live_mode shows the refusal line with error tone and leaves Buy disabled in ${locale}`, async () => {
    const { html } = await serveNative(`native-preview-409-${locale}`, { shell: copy.shell, path: '/shop/reef-tee', projection: withPreview('test', product) });
    const ui = driveNativeCheckout(html, previewRefusalResponder);
    await ui.click();
    assert.equal(ui.status.textContent, copy.refused);
    assert.equal(ui.status.attrs['data-ejecta-status-tone'], 'error');
    assert.equal(ui.button.disabled, true, 'a refused preview control must not invite a repeat');
    assert.equal(ui.redirects.length, 0);
    assert.doesNotMatch(ui.status.textContent, /try again|再試|もう一度|再试/i);
    await ui.click();
    assert.equal(ui.countOf('/api/checkout'), 1, 'zero new checkout calls after the refusal');
  });
}

test('a preview page also names the currency refusal and leaves Buy disabled', async () => {
  const { html } = await serveNative('native-preview-currency-refused', { shell, projection: withPreview('test', product) });
  const ui = driveNativeCheckout(html, currencyRefusalResponder);
  await ui.click();

  assert.equal(ui.status.textContent, "This item can't be paid for with this site's payment method.");
  assert.equal(ui.status.getAttribute('data-ejecta-status-tone'), 'error');
  assert.equal(ui.button.disabled, true);
  assert.equal(ui.button.getAttribute('aria-busy'), null);
  assert.equal(ui.redirects.length, 0);
  assert.deepEqual(ui.calls.map((call) => call.url), ['/api/cart/items', '/api/checkout']);

  await ui.click();
  assert.equal(ui.calls.length, 2, 'no new requests after the refusal');
});

test('on a preview page other failures keep their own lines and the control stays retryable', async () => {
  const { html } = await serveNative('native-preview-other-failure', { shell, path: '/shop/reef-tee', projection: withPreview('test', product) });
  const other = driveNativeCheckout(html, async (url) => (url === '/api/cart/items'
    ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] })
    : Response.json({ error: 'cart_empty' }, { status: 409 })));
  await other.click();
  assert.equal(other.status.textContent, 'Unable to start checkout. Please try again.');
  assert.equal(other.button.disabled, false);
  assert.equal(other.status.attrs['data-ejecta-status-tone'], 'error');
  const conflict = driveNativeCheckout(html, conflictResponder);
  await conflict.click();
  assert.equal(conflict.status.textContent, 'A checkout is already in progress. Another one cannot be started right now.');
  assert.equal(conflict.button.disabled, true);
});

// Old shape: a projection body without the field — or with a value this consumer does not know —
// is today's page, byte for byte, script included. The snapshots were taken from the emitter
// before preview_checkout existed.
// They are the no-preview baseline, updated when the failure line gained its error tone so that
// success and failure stay distinguishable, and when the currency refusal joined the script.
// The delivery-address form that Buy can open came later: its pieces are taken out of the page before
// comparing (fixtures/native-address-before.mjs), so the snapshots stay and every other byte is compared.
const OLD_SHAPE_GRID = "<!doctype html><html data-theme=\"reef\"><head><title>Donor</title></head><body><header>NAV</header><main>\n<section data-storefront-source=\"native\" class=\"dc-native-grid st-runtime\"><div class=\"st-cells\"><article class=\"st-cell st-native-card\"><a href=\"/shop/reef-tee\"><img class=\"st-img\" src=\"/tee.jpg\" alt=\"Reef Tee\"><h2>Reef Tee</h2><p>USD 19.00</p></a><button type=\"button\" class=\"dc-native-buy\" data-native-sku=\"tee-sku\">Buy now</button><p data-native-status role=\"status\" class=\"st-runtime-status\"></p></article></div></section><script>(function(){const C={\"error\":\"Unable to start checkout. Please try again.\",\"conflict\":\"A checkout is already in progress. Another one cannot be started right now.\",\"currencyRefused\":\"This item can't be paid for with this site's payment method.\",\"notOpen\":\"This shop is not taking payments yet.\",\"busy\":\"Processing…\",\"emailLabel\":\"Email for your order confirmation\",\"emailRequired\":\"Enter your email address to continue to payment.\",\"emailInvalid\":\"Please enter a valid email address.\",\"emailConflict\":\"This order is already linked to a different email address. Please enter the same address as before.\"};const E=['customer_email_required','customer_email_invalid','customer_email_conflict'];const W=new WeakSet();const T=['https://payment-stage.ecpay.com.tw','https://payment.ecpay.com.tw'];function ask(button,code){const parent=button.parentElement;let field=parent&&parent.querySelector?parent.querySelector('[data-native-email-field]'):null;const doc=button.ownerDocument;if(!field&&parent&&doc&&doc.createElement&&parent.insertBefore){const wrap=doc.createElement('div');wrap.setAttribute('data-native-email','');const label=doc.createElement('label');const caption=doc.createElement('span');caption.textContent=C.emailLabel;field=doc.createElement('input');field.setAttribute('type','email');field.setAttribute('autocomplete','email');field.setAttribute('required','');field.setAttribute('aria-label',C.emailLabel);field.setAttribute('data-native-email-field','');if(field.addEventListener)field.addEventListener('keydown',function(e){if(e&&e.key==='Enter'){if(e.preventDefault)e.preventDefault();if(button.click)button.click()}});label.appendChild(caption);label.appendChild(field);wrap.appendChild(label);parent.insertBefore(wrap,button)}if(field){field.disabled=false;field.setAttribute('aria-invalid','true');if(field.focus)field.focus()}return code==='customer_email_invalid'?C.emailInvalid:code==='customer_email_conflict'?C.emailConflict:C.emailRequired}function post(fp){const a=fp.action,f=fp.fields;if(typeof a!=='string'||!a||/[\\u0000-\\u001f\\u007f-\\u009f]/.test(a))return false;let u;try{u=new URL(a)}catch(e){return false}if(u.protocol!=='https:'||u.username||u.password||T.indexOf(u.origin)<0)return false;if(!f||typeof f!=='object'||Array.isArray(f))return false;const names=Object.keys(f);if(!names.length||names.length>64)return false;let total=0;for(let i=0;i<names.length;i++){const n=names[i],v=f[n];if(n.length>64||!/^[A-Za-z][A-Za-z0-9_.:-]*$/.test(n)||typeof v!=='string'||v.length>8192||/[\\u0000-\\u001f\\u007f-\\u009f]/.test(v))return false;total+=n.length+v.length;if(total>32768)return false}if(!document.createElement)return false;const host=document.body||document.documentElement;if(!host||!host.appendChild)return false;const form=document.createElement('form');const submit=form.submit,add=form.appendChild,drop=form.remove;if(typeof submit!=='function'||typeof add!=='function')return false;for(let i=0;i<names.length;i++){if(names[i] in form||names[i].toLowerCase() in form)return false}form.method='POST';form.action=a;if(form.setAttribute)form.setAttribute('hidden','');for(let i=0;i<names.length;i++){const input=document.createElement('input');input.type='hidden';input.name=names[i];input.value=f[names[i]];add.call(form,input)}host.appendChild(form);let sent=false;try{submit.call(form);sent=true}catch(e){sent=false}finally{if(typeof drop==='function')drop.call(form);else if(host.removeChild)host.removeChild(form)}return sent}function launch(r){if(!r||typeof r!=='object')return false;if(r.form_post&&typeof r.form_post==='object')return post(r.form_post);if(typeof r.redirect_url!=='string')return false;window.location.assign(r.redirect_url);return true}document.addEventListener('click',async function(event){const button=event.target&&event.target.closest&&event.target.closest('[data-native-sku]');if(!button||button.disabled)return;const sku=button.getAttribute('data-native-sku');if(!sku)return;const idle=button.textContent;const status=button.parentElement&&button.parentElement.querySelector('[data-native-status]');if(status){status.textContent='';status.removeAttribute('data-ejecta-status-tone')}button.disabled=true;button.setAttribute('aria-busy','true');if(C.busy)button.textContent=C.busy;const parent=button.parentElement;const field=parent&&parent.querySelector?parent.querySelector('[data-native-email-field]'):null;const email=field&&typeof field.value==='string'?field.value.trim():'';if(field)field.disabled=true;let conflict=false;let currencyRefused=false;let notOpen=false;let emailCode='';try{if(!W.has(button)){const cart=await fetch('/api/cart',{method:'GET',credentials:'same-origin'});if(!cart.ok)throw new Error('cart failed');const held=await cart.json().catch(function(){return null});if(!held||!Array.isArray(held.lines))throw new Error('cart failed');let has=false;for(let i=0;i<held.lines.length;i++){const l=held.lines[i];if(l&&l.sku===sku&&Number(l.qty)>=1)has=true}if(!has){const added=await fetch('/api/cart/items',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({sku:sku,qty:1})});if(!added.ok)throw new Error('add failed')}}const lang=(document.documentElement&&document.documentElement.lang||'').trim();const body=email?JSON.stringify(lang?{lang:lang,customer_email:email}:{customer_email:email}):lang?JSON.stringify({lang:lang}):null;const checkout=await fetch('/api/checkout',body?{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:body}:{method:'POST',credentials:'same-origin'});const result=await checkout.json().catch(function(){return null});if(!checkout.ok){if(result&&typeof result.error==='string'&&E.indexOf(result.error)>=0)emailCode=result.error;conflict=checkout.status===409&&!!result&&result.error==='checkout_attempt_conflict';currencyRefused=checkout.status===409&&!!result&&result.code==='rail_currency_unsupported';notOpen=checkout.status===409&&!!result&&result.checkout_available===false&&result.error!=='preview_checkout_live_mode';throw new Error('checkout failed')}if(!launch(result))throw new Error('checkout failed')}catch(error){button.removeAttribute('aria-busy');button.textContent=idle;let emailMsg='';if(emailCode){W.add(button);emailMsg=ask(button,emailCode)}else if(field)field.disabled=false;if(!conflict&&!currencyRefused&&!notOpen)button.disabled=false;if(status){status.textContent=emailMsg?emailMsg:notOpen?C.notOpen:currencyRefused?C.currencyRefused:conflict?C.conflict:C.error;status.setAttribute('data-ejecta-status-tone','error')}}})})()</script><script>try{(function nativeMemberPriceClient(C, formatMoney) {\n\tconst own = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);\n\tlet nodes = document.querySelectorAll('.st-native-card');\n\tif (!nodes || !nodes.length) nodes = document.querySelectorAll('.st-native-detail');\n\tif (!nodes || nodes.length !== C.items.length) return;\n\tconst entries = [];\n\tconst skus = [];\n\tfor (let i = 0; i < nodes.length; i++) {\n\t\tconst it = C.items[i];\n\t\tif (!it) continue;\n\t\tif (skus.indexOf(it.s) < 0) {\n\t\t\tif (skus.length >= 100) continue;\n\t\t\tskus.push(it.s);\n\t\t}\n\t\tentries.push({ el: nodes[i], sku: it.s, minor: it.m, cur: it.c, rail: it.r, ecpay: it.e === 1, choice: it.k === 1, buy: nodes[i].querySelector('.dc-native-buy'), amounts: null, line: null, seq: 0, methods: null });\n\t}\n\tif (!entries.length) return;\n\tconst money = (e, n) => formatMoney({ minor: n, currency: e.cur, locale: C.locale });\n\tasync function get(url, init) {\n\t\ttry {\n\t\t\tconst res = await fetch(url, init);\n\t\t\tif (!res.ok) return { status: res.status, data: null };\n\t\t\treturn { status: res.status, data: await res.json().catch(() => null) };\n\t\t} catch (x) { return { status: 0, data: null }; }\n\t}\n\t// Each way of paying that has a member price: a whole number above 0 and below the catalogue price.\n\tfunction amountsOf(e, all) {\n\t\tif (!own(all, e.sku)) return null;\n\t\tconst p = all[e.sku];\n\t\tconst out = Object.create(null);\n\t\tlet any = false;\n\t\tfor (const k of ['cart', 'cart_ecpay', 'cart_square', 'sheet']) {\n\t\t\tif (own(p, k) && Number.isSafeInteger(p[k]) && p[k] > 0 && p[k] < e.minor) { out[k] = p[k]; any = true; }\n\t\t}\n\t\treturn any ? out : null;\n\t}\n\t// The payment method the buyer has checked beside this item's Buy ('' when there is none).\n\tfunction chosen(e) {\n\t\tconst inputs = e.el.querySelectorAll('input');\n\t\tfor (let i = 0; i < inputs.length; i++) {\n\t\t\tconst r = inputs[i];\n\t\t\tif (r && r.type === 'radio' && r.name === 'native-rail-' + e.sku && r.checked) return typeof r.value === 'string' ? r.value : '';\n\t\t}\n\t\treturn '';\n\t}\n\t// The in-page checkout hides the Buy button when it opens.\n\tconst sheetOpen = (e) => !!(e.buy && e.buy.hidden);\n\t// How many delivery methods the in-page checkout would list: -1 when that is unknown.\n\tfunction methodCount(e) {\n\t\tif (!e.methods) {\n\t\t\te.methods = (async () => {\n\t\t\t\tconst r = await get('/api/v2/ecpay/logistics/delivery-options?site_id=' + encodeURIComponent(C.site) + '&items_minor=' + encodeURIComponent(String(e.minor)), { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } });\n\t\t\t\tif (r.status === 404) return 0;\n\t\t\t\tconst d = r.data;\n\t\t\t\tif (!d || typeof d !== 'object' || d.ok !== true || !Array.isArray(d.options)) return -1;\n\t\t\t\treturn d.options.filter((x) => x && typeof x.sub_type === 'string' && (x.logistics_type === 'CVS' || x.logistics_type === 'HOME')).length;\n\t\t\t})();\n\t\t}\n\t\treturn e.methods;\n\t}\n\t// The first payment method of the Owner, which a press that names none takes.\n\tlet firstRail = null;\n\tfunction firstMethod() {\n\t\tif (!firstRail) {\n\t\t\tfirstRail = (async () => {\n\t\t\t\tconst r = await get('/api/checkout/availability', { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });\n\t\t\t\tconst l = r.data && typeof r.data === 'object' ? r.data.checkout_rails : null;\n\t\t\t\treturn Array.isArray(l) && l.length && typeof l[0] === 'string' ? l[0] : '';\n\t\t\t})();\n\t\t}\n\t\treturn firstRail;\n\t}\n\t// What the button the buyer would press charges now, 0 where there is nothing to say.\n\tasync function door(e) {\n\t\tconst a = e.amounts;\n\t\tif (!a || sheetOpen(e)) return 0;\n\t\tconst pick = chosen(e);\n\t\tif (e.ecpay && (!pick || pick === 'ecpay')) {\n\t\t\tconst n = await methodCount(e);\n\t\t\tif (n < 0) return 0;\n\t\t\tif (n > 0) return a.sheet || 0;\n\t\t}\n\t\tconst name = pick || e.rail;\n\t\tlet k = '';\n\t\tif (name) k = name === 'ecpay' ? 'cart_ecpay' : name === 'square' ? 'cart_square' : 'cart';\n\t\telse {\n\t\t\tconst x = a.cart, y = a.cart_ecpay, z = a.cart_square;\n\t\t\tif (x === undefined && y === undefined && z === undefined) return 0;\n\t\t\tif (x !== undefined && x === y && y === z) return x;\n\t\t\tconst first = await firstMethod();\n\t\t\tk = first === 'ecpay' ? 'cart_ecpay' : first === 'square' ? 'cart_square' : first ? 'cart' : '';\n\t\t}\n\t\treturn k && a[k] ? a[k] : 0;\n\t}\n\tfunction drop(e) {\n\t\tif (e.line && e.line.parentNode) e.line.parentNode.removeChild(e.line);\n\t\te.line = null;\n\t}\n\tfunction show(e, amt) {\n\t\ttry {\n\t\t\tif (!amt) { drop(e); return; }\n\t\t\tif (!e.line) {\n\t\t\t\t// The catalogue price is the first paragraph after the heading; the line goes inside it.\n\t\t\t\tconst at = e.el.querySelector('h1 ~ p, h2 ~ p');\n\t\t\t\tif (!at) return;\n\t\t\t\tconst line = document.createElement('span');\n\t\t\t\tline.className = 'st-native-member-price';\n\t\t\t\tline.style.display = 'block';\n\t\t\t\tat.appendChild(line);\n\t\t\t\te.line = line;\n\t\t\t}\n\t\t\te.line.textContent = C.word + ' ' + money(e, amt);\n\t\t} catch (x) { /* the page stays as it is */ }\n\t}\n\t// The line is decided at the moment it is written: a choice that changed while a read was out\n\t// makes the answer start again, and an older answer is dropped.\n\tasync function refresh(e) {\n\t\tconst n = ++e.seq;\n\t\tconst key = chosen(e) + '|' + sheetOpen(e);\n\t\tlet amt = 0;\n\t\ttry { amt = await door(e); } catch (x) { amt = 0; }\n\t\tif (n !== e.seq) return;\n\t\tif (key !== chosen(e) + '|' + sheetOpen(e)) { refresh(e); return; }\n\t\tshow(e, amt);\n\t}\n\t// Each read of the viewer starts a generation; an answer from an older one is worth nothing.\n\tlet gen = 0;\n\tlet wired = false;\n\tfunction wire() {\n\t\tif (wired) return;\n\t\twired = true;\n\t\t// The payment choice only exists on a page whose items list one.\n\t\tconst CHOICE = 'change';\n\t\tif (entries.some((e) => e.choice)) {\n\t\t\tdocument.addEventListener(CHOICE, function (ev) {\n\t\t\t\tconst t = ev && ev.target;\n\t\t\t\tif (!t || t.type !== 'radio') return;\n\t\t\t\tfor (const e of entries) if (e.amounts && t.name === 'native-rail-' + e.sku) refresh(e);\n\t\t\t});\n\t\t}\n\t\tfor (const e of entries) {\n\t\t\tif (e.ecpay && e.buy && typeof MutationObserver === 'function') new MutationObserver(() => { if (e.amounts) refresh(e); }).observe(e.buy, { attributes: true, attributeFilter: ['hidden'] });\n\t\t}\n\t}\n\tasync function load() {\n\t\tconst mine = ++gen;\n\t\tconst r = await get('/api/me?' + skus.map((s) => 'price_sku=' + encodeURIComponent(s)).join('&') + '&price_sheet=1', { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });\n\t\tif (mine !== gen) return;\n\t\tconst all = r.data && own(r.data, 'member_prices') ? r.data.member_prices : null;\n\t\tif (!all || typeof all !== 'object' || Array.isArray(all)) return;\n\t\tlet any = false;\n\t\tfor (const e of entries) { e.amounts = amountsOf(e, all); if (e.amounts) any = true; }\n\t\tif (!any) return;\n\t\twire();\n\t\tfor (const e of entries) if (e.amounts) refresh(e);\n\t}\n\t// A page restored from the back/forward cache shows the last viewer's lines: take them all away,\n\t// forget what was read, and read again as at load.\n\tconst SHOWN = 'pageshow';\n\tif (typeof window === 'object' && window && typeof window.addEventListener === 'function') {\n\t\twindow.addEventListener(SHOWN, function (ev) {\n\t\t\tif (!ev || !ev.persisted) return;\n\t\t\tgen++;\n\t\t\tfirstRail = null;\n\t\t\tfor (const e of entries) { e.seq++; e.amounts = null; e.methods = null; drop(e); }\n\t\t\tload().catch(() => { /* the page stays as it is */ });\n\t\t});\n\t}\n\tload().catch(() => { /* the page stays as it is */ });\n})({\"word\":\"Member price\",\"locale\":\"en-US\",\"site\":\"\",\"items\":[{\"s\":\"tee-sku\",\"m\":1900,\"c\":\"USD\",\"r\":\"\",\"e\":0,\"k\":0}]},function formatMoney({ minor, currency, locale }) {\n\tconst code = String(currency || 'USD').toUpperCase();\n\t// The decimals a stored amount is charged in; never Intl's. Inlined into pages as text, so the\n\t// table lives here.\n\tconst zero = ['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'];\n\tconst three = ['BHD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'];\n\tconst digits = zero.indexOf(code) >= 0 ? 0 : three.indexOf(code) >= 0 ? 3 : 2;\n\tconst pageLocale = locale || 'en-US';\n\ttry {\n\t\tconst probe = new Intl.NumberFormat(pageLocale, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' });\n\t\tconst symbol = (probe.formatToParts(0).find((part) => part.type === 'currency') || {}).value;\n\t\tconst language = String(pageLocale).toLowerCase().split('-')[0];\n\t\tconst ownYen = (language === 'ja' && code === 'JPY') || (language === 'zh' && code === 'CNY');\n\t\tconst currencyDisplay = symbol === '$' || ((symbol === '¥' || symbol === '￥') && !ownYen) ? 'code' : 'symbol';\n\t\treturn new Intl.NumberFormat(pageLocale, { style: 'currency', currency: code, currencyDisplay, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(minor) / (10 ** digits)).replace(/￥/g, '¥');\n\t} catch {\n\t\treturn `${minor} ${code}`.trim();\n\t}\n})}catch(e){}</script>\n</main><footer>FOOT</footer></body></html>";
const OLD_SHAPE_DETAIL = "<!doctype html><html data-theme=\"reef\"><head><title>Reef Tee</title>\n<meta name=\"description\" content=\"Repo-backed copy\">\n<meta property=\"og:type\" content=\"product\">\n<meta property=\"og:title\" content=\"Reef Tee\">\n<meta property=\"og:description\" content=\"Repo-backed copy\">\n<meta property=\"og:image\" content=\"/tee.jpg\">\n<meta property=\"og:url\" content=\"https://site.example/shop/reef-tee\">\n<meta name=\"twitter:card\" content=\"summary_large_image\">\n<meta name=\"twitter:title\" content=\"Reef Tee\">\n<meta name=\"twitter:description\" content=\"Repo-backed copy\">\n<meta name=\"twitter:image\" content=\"/tee.jpg\">\n<link rel=\"canonical\" href=\"https://site.example/shop/reef-tee\">\n</head><body><header>NAV</header><main>\n<article data-storefront-source=\"native\" class=\"dc-native-product st-runtime st-native-detail\"><p><a href=\"/shop\">Shop</a></p><h1>Reef Tee</h1><img class=\"st-img\" src=\"/tee.jpg\" alt=\"Reef Tee\"><p>USD 19.00</p><p>Repo-backed copy</p><div class=\"st-native-actions\"><button type=\"button\" class=\"dc-native-buy\" data-native-sku=\"tee-sku\">Buy now</button><p data-native-status role=\"status\" class=\"st-runtime-status\"></p></div></article><script>(function(){const C={\"error\":\"Unable to start checkout. Please try again.\",\"conflict\":\"A checkout is already in progress. Another one cannot be started right now.\",\"currencyRefused\":\"This item can't be paid for with this site's payment method.\",\"notOpen\":\"This shop is not taking payments yet.\",\"busy\":\"Processing…\",\"emailLabel\":\"Email for your order confirmation\",\"emailRequired\":\"Enter your email address to continue to payment.\",\"emailInvalid\":\"Please enter a valid email address.\",\"emailConflict\":\"This order is already linked to a different email address. Please enter the same address as before.\"};const E=['customer_email_required','customer_email_invalid','customer_email_conflict'];const W=new WeakSet();const T=['https://payment-stage.ecpay.com.tw','https://payment.ecpay.com.tw'];function ask(button,code){const parent=button.parentElement;let field=parent&&parent.querySelector?parent.querySelector('[data-native-email-field]'):null;const doc=button.ownerDocument;if(!field&&parent&&doc&&doc.createElement&&parent.insertBefore){const wrap=doc.createElement('div');wrap.setAttribute('data-native-email','');const label=doc.createElement('label');const caption=doc.createElement('span');caption.textContent=C.emailLabel;field=doc.createElement('input');field.setAttribute('type','email');field.setAttribute('autocomplete','email');field.setAttribute('required','');field.setAttribute('aria-label',C.emailLabel);field.setAttribute('data-native-email-field','');if(field.addEventListener)field.addEventListener('keydown',function(e){if(e&&e.key==='Enter'){if(e.preventDefault)e.preventDefault();if(button.click)button.click()}});label.appendChild(caption);label.appendChild(field);wrap.appendChild(label);parent.insertBefore(wrap,button)}if(field){field.disabled=false;field.setAttribute('aria-invalid','true');if(field.focus)field.focus()}return code==='customer_email_invalid'?C.emailInvalid:code==='customer_email_conflict'?C.emailConflict:C.emailRequired}function post(fp){const a=fp.action,f=fp.fields;if(typeof a!=='string'||!a||/[\\u0000-\\u001f\\u007f-\\u009f]/.test(a))return false;let u;try{u=new URL(a)}catch(e){return false}if(u.protocol!=='https:'||u.username||u.password||T.indexOf(u.origin)<0)return false;if(!f||typeof f!=='object'||Array.isArray(f))return false;const names=Object.keys(f);if(!names.length||names.length>64)return false;let total=0;for(let i=0;i<names.length;i++){const n=names[i],v=f[n];if(n.length>64||!/^[A-Za-z][A-Za-z0-9_.:-]*$/.test(n)||typeof v!=='string'||v.length>8192||/[\\u0000-\\u001f\\u007f-\\u009f]/.test(v))return false;total+=n.length+v.length;if(total>32768)return false}if(!document.createElement)return false;const host=document.body||document.documentElement;if(!host||!host.appendChild)return false;const form=document.createElement('form');const submit=form.submit,add=form.appendChild,drop=form.remove;if(typeof submit!=='function'||typeof add!=='function')return false;for(let i=0;i<names.length;i++){if(names[i] in form||names[i].toLowerCase() in form)return false}form.method='POST';form.action=a;if(form.setAttribute)form.setAttribute('hidden','');for(let i=0;i<names.length;i++){const input=document.createElement('input');input.type='hidden';input.name=names[i];input.value=f[names[i]];add.call(form,input)}host.appendChild(form);let sent=false;try{submit.call(form);sent=true}catch(e){sent=false}finally{if(typeof drop==='function')drop.call(form);else if(host.removeChild)host.removeChild(form)}return sent}function launch(r){if(!r||typeof r!=='object')return false;if(r.form_post&&typeof r.form_post==='object')return post(r.form_post);if(typeof r.redirect_url!=='string')return false;window.location.assign(r.redirect_url);return true}document.addEventListener('click',async function(event){const button=event.target&&event.target.closest&&event.target.closest('[data-native-sku]');if(!button||button.disabled)return;const sku=button.getAttribute('data-native-sku');if(!sku)return;const idle=button.textContent;const status=button.parentElement&&button.parentElement.querySelector('[data-native-status]');if(status){status.textContent='';status.removeAttribute('data-ejecta-status-tone')}button.disabled=true;button.setAttribute('aria-busy','true');if(C.busy)button.textContent=C.busy;const parent=button.parentElement;const field=parent&&parent.querySelector?parent.querySelector('[data-native-email-field]'):null;const email=field&&typeof field.value==='string'?field.value.trim():'';if(field)field.disabled=true;let conflict=false;let currencyRefused=false;let notOpen=false;let emailCode='';try{if(!W.has(button)){const cart=await fetch('/api/cart',{method:'GET',credentials:'same-origin'});if(!cart.ok)throw new Error('cart failed');const held=await cart.json().catch(function(){return null});if(!held||!Array.isArray(held.lines))throw new Error('cart failed');let has=false;for(let i=0;i<held.lines.length;i++){const l=held.lines[i];if(l&&l.sku===sku&&Number(l.qty)>=1)has=true}if(!has){const added=await fetch('/api/cart/items',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({sku:sku,qty:1})});if(!added.ok)throw new Error('add failed')}}const lang=(document.documentElement&&document.documentElement.lang||'').trim();const body=email?JSON.stringify(lang?{lang:lang,customer_email:email}:{customer_email:email}):lang?JSON.stringify({lang:lang}):null;const checkout=await fetch('/api/checkout',body?{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:body}:{method:'POST',credentials:'same-origin'});const result=await checkout.json().catch(function(){return null});if(!checkout.ok){if(result&&typeof result.error==='string'&&E.indexOf(result.error)>=0)emailCode=result.error;conflict=checkout.status===409&&!!result&&result.error==='checkout_attempt_conflict';currencyRefused=checkout.status===409&&!!result&&result.code==='rail_currency_unsupported';notOpen=checkout.status===409&&!!result&&result.checkout_available===false&&result.error!=='preview_checkout_live_mode';throw new Error('checkout failed')}if(!launch(result))throw new Error('checkout failed')}catch(error){button.removeAttribute('aria-busy');button.textContent=idle;let emailMsg='';if(emailCode){W.add(button);emailMsg=ask(button,emailCode)}else if(field)field.disabled=false;if(!conflict&&!currencyRefused&&!notOpen)button.disabled=false;if(status){status.textContent=emailMsg?emailMsg:notOpen?C.notOpen:currencyRefused?C.currencyRefused:conflict?C.conflict:C.error;status.setAttribute('data-ejecta-status-tone','error')}}})})()</script><script>try{(function nativeMemberPriceClient(C, formatMoney) {\n\tconst own = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);\n\tlet nodes = document.querySelectorAll('.st-native-card');\n\tif (!nodes || !nodes.length) nodes = document.querySelectorAll('.st-native-detail');\n\tif (!nodes || nodes.length !== C.items.length) return;\n\tconst entries = [];\n\tconst skus = [];\n\tfor (let i = 0; i < nodes.length; i++) {\n\t\tconst it = C.items[i];\n\t\tif (!it) continue;\n\t\tif (skus.indexOf(it.s) < 0) {\n\t\t\tif (skus.length >= 100) continue;\n\t\t\tskus.push(it.s);\n\t\t}\n\t\tentries.push({ el: nodes[i], sku: it.s, minor: it.m, cur: it.c, rail: it.r, ecpay: it.e === 1, choice: it.k === 1, buy: nodes[i].querySelector('.dc-native-buy'), amounts: null, line: null, seq: 0, methods: null });\n\t}\n\tif (!entries.length) return;\n\tconst money = (e, n) => formatMoney({ minor: n, currency: e.cur, locale: C.locale });\n\tasync function get(url, init) {\n\t\ttry {\n\t\t\tconst res = await fetch(url, init);\n\t\t\tif (!res.ok) return { status: res.status, data: null };\n\t\t\treturn { status: res.status, data: await res.json().catch(() => null) };\n\t\t} catch (x) { return { status: 0, data: null }; }\n\t}\n\t// Each way of paying that has a member price: a whole number above 0 and below the catalogue price.\n\tfunction amountsOf(e, all) {\n\t\tif (!own(all, e.sku)) return null;\n\t\tconst p = all[e.sku];\n\t\tconst out = Object.create(null);\n\t\tlet any = false;\n\t\tfor (const k of ['cart', 'cart_ecpay', 'cart_square', 'sheet']) {\n\t\t\tif (own(p, k) && Number.isSafeInteger(p[k]) && p[k] > 0 && p[k] < e.minor) { out[k] = p[k]; any = true; }\n\t\t}\n\t\treturn any ? out : null;\n\t}\n\t// The payment method the buyer has checked beside this item's Buy ('' when there is none).\n\tfunction chosen(e) {\n\t\tconst inputs = e.el.querySelectorAll('input');\n\t\tfor (let i = 0; i < inputs.length; i++) {\n\t\t\tconst r = inputs[i];\n\t\t\tif (r && r.type === 'radio' && r.name === 'native-rail-' + e.sku && r.checked) return typeof r.value === 'string' ? r.value : '';\n\t\t}\n\t\treturn '';\n\t}\n\t// The in-page checkout hides the Buy button when it opens.\n\tconst sheetOpen = (e) => !!(e.buy && e.buy.hidden);\n\t// How many delivery methods the in-page checkout would list: -1 when that is unknown.\n\tfunction methodCount(e) {\n\t\tif (!e.methods) {\n\t\t\te.methods = (async () => {\n\t\t\t\tconst r = await get('/api/v2/ecpay/logistics/delivery-options?site_id=' + encodeURIComponent(C.site) + '&items_minor=' + encodeURIComponent(String(e.minor)), { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } });\n\t\t\t\tif (r.status === 404) return 0;\n\t\t\t\tconst d = r.data;\n\t\t\t\tif (!d || typeof d !== 'object' || d.ok !== true || !Array.isArray(d.options)) return -1;\n\t\t\t\treturn d.options.filter((x) => x && typeof x.sub_type === 'string' && (x.logistics_type === 'CVS' || x.logistics_type === 'HOME')).length;\n\t\t\t})();\n\t\t}\n\t\treturn e.methods;\n\t}\n\t// The first payment method of the Owner, which a press that names none takes.\n\tlet firstRail = null;\n\tfunction firstMethod() {\n\t\tif (!firstRail) {\n\t\t\tfirstRail = (async () => {\n\t\t\t\tconst r = await get('/api/checkout/availability', { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });\n\t\t\t\tconst l = r.data && typeof r.data === 'object' ? r.data.checkout_rails : null;\n\t\t\t\treturn Array.isArray(l) && l.length && typeof l[0] === 'string' ? l[0] : '';\n\t\t\t})();\n\t\t}\n\t\treturn firstRail;\n\t}\n\t// What the button the buyer would press charges now, 0 where there is nothing to say.\n\tasync function door(e) {\n\t\tconst a = e.amounts;\n\t\tif (!a || sheetOpen(e)) return 0;\n\t\tconst pick = chosen(e);\n\t\tif (e.ecpay && (!pick || pick === 'ecpay')) {\n\t\t\tconst n = await methodCount(e);\n\t\t\tif (n < 0) return 0;\n\t\t\tif (n > 0) return a.sheet || 0;\n\t\t}\n\t\tconst name = pick || e.rail;\n\t\tlet k = '';\n\t\tif (name) k = name === 'ecpay' ? 'cart_ecpay' : name === 'square' ? 'cart_square' : 'cart';\n\t\telse {\n\t\t\tconst x = a.cart, y = a.cart_ecpay, z = a.cart_square;\n\t\t\tif (x === undefined && y === undefined && z === undefined) return 0;\n\t\t\tif (x !== undefined && x === y && y === z) return x;\n\t\t\tconst first = await firstMethod();\n\t\t\tk = first === 'ecpay' ? 'cart_ecpay' : first === 'square' ? 'cart_square' : first ? 'cart' : '';\n\t\t}\n\t\treturn k && a[k] ? a[k] : 0;\n\t}\n\tfunction drop(e) {\n\t\tif (e.line && e.line.parentNode) e.line.parentNode.removeChild(e.line);\n\t\te.line = null;\n\t}\n\tfunction show(e, amt) {\n\t\ttry {\n\t\t\tif (!amt) { drop(e); return; }\n\t\t\tif (!e.line) {\n\t\t\t\t// The catalogue price is the first paragraph after the heading; the line goes inside it.\n\t\t\t\tconst at = e.el.querySelector('h1 ~ p, h2 ~ p');\n\t\t\t\tif (!at) return;\n\t\t\t\tconst line = document.createElement('span');\n\t\t\t\tline.className = 'st-native-member-price';\n\t\t\t\tline.style.display = 'block';\n\t\t\t\tat.appendChild(line);\n\t\t\t\te.line = line;\n\t\t\t}\n\t\t\te.line.textContent = C.word + ' ' + money(e, amt);\n\t\t} catch (x) { /* the page stays as it is */ }\n\t}\n\t// The line is decided at the moment it is written: a choice that changed while a read was out\n\t// makes the answer start again, and an older answer is dropped.\n\tasync function refresh(e) {\n\t\tconst n = ++e.seq;\n\t\tconst key = chosen(e) + '|' + sheetOpen(e);\n\t\tlet amt = 0;\n\t\ttry { amt = await door(e); } catch (x) { amt = 0; }\n\t\tif (n !== e.seq) return;\n\t\tif (key !== chosen(e) + '|' + sheetOpen(e)) { refresh(e); return; }\n\t\tshow(e, amt);\n\t}\n\t// Each read of the viewer starts a generation; an answer from an older one is worth nothing.\n\tlet gen = 0;\n\tlet wired = false;\n\tfunction wire() {\n\t\tif (wired) return;\n\t\twired = true;\n\t\t// The payment choice only exists on a page whose items list one.\n\t\tconst CHOICE = 'change';\n\t\tif (entries.some((e) => e.choice)) {\n\t\t\tdocument.addEventListener(CHOICE, function (ev) {\n\t\t\t\tconst t = ev && ev.target;\n\t\t\t\tif (!t || t.type !== 'radio') return;\n\t\t\t\tfor (const e of entries) if (e.amounts && t.name === 'native-rail-' + e.sku) refresh(e);\n\t\t\t});\n\t\t}\n\t\tfor (const e of entries) {\n\t\t\tif (e.ecpay && e.buy && typeof MutationObserver === 'function') new MutationObserver(() => { if (e.amounts) refresh(e); }).observe(e.buy, { attributes: true, attributeFilter: ['hidden'] });\n\t\t}\n\t}\n\tasync function load() {\n\t\tconst mine = ++gen;\n\t\tconst r = await get('/api/me?' + skus.map((s) => 'price_sku=' + encodeURIComponent(s)).join('&') + '&price_sheet=1', { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });\n\t\tif (mine !== gen) return;\n\t\tconst all = r.data && own(r.data, 'member_prices') ? r.data.member_prices : null;\n\t\tif (!all || typeof all !== 'object' || Array.isArray(all)) return;\n\t\tlet any = false;\n\t\tfor (const e of entries) { e.amounts = amountsOf(e, all); if (e.amounts) any = true; }\n\t\tif (!any) return;\n\t\twire();\n\t\tfor (const e of entries) if (e.amounts) refresh(e);\n\t}\n\t// A page restored from the back/forward cache shows the last viewer's lines: take them all away,\n\t// forget what was read, and read again as at load.\n\tconst SHOWN = 'pageshow';\n\tif (typeof window === 'object' && window && typeof window.addEventListener === 'function') {\n\t\twindow.addEventListener(SHOWN, function (ev) {\n\t\t\tif (!ev || !ev.persisted) return;\n\t\t\tgen++;\n\t\t\tfirstRail = null;\n\t\t\tfor (const e of entries) { e.seq++; e.amounts = null; e.methods = null; drop(e); }\n\t\t\tload().catch(() => { /* the page stays as it is */ });\n\t\t});\n\t}\n\tload().catch(() => { /* the page stays as it is */ });\n})({\"word\":\"Member price\",\"locale\":\"en-US\",\"site\":\"\",\"items\":[{\"s\":\"tee-sku\",\"m\":1900,\"c\":\"USD\",\"r\":\"\",\"e\":0,\"k\":0}]},function formatMoney({ minor, currency, locale }) {\n\tconst code = String(currency || 'USD').toUpperCase();\n\t// The decimals a stored amount is charged in; never Intl's. Inlined into pages as text, so the\n\t// table lives here.\n\tconst zero = ['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'];\n\tconst three = ['BHD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'];\n\tconst digits = zero.indexOf(code) >= 0 ? 0 : three.indexOf(code) >= 0 ? 3 : 2;\n\tconst pageLocale = locale || 'en-US';\n\ttry {\n\t\tconst probe = new Intl.NumberFormat(pageLocale, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' });\n\t\tconst symbol = (probe.formatToParts(0).find((part) => part.type === 'currency') || {}).value;\n\t\tconst language = String(pageLocale).toLowerCase().split('-')[0];\n\t\tconst ownYen = (language === 'ja' && code === 'JPY') || (language === 'zh' && code === 'CNY');\n\t\tconst currencyDisplay = symbol === '$' || ((symbol === '¥' || symbol === '￥') && !ownYen) ? 'code' : 'symbol';\n\t\treturn new Intl.NumberFormat(pageLocale, { style: 'currency', currency: code, currencyDisplay, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(minor) / (10 ** digits)).replace(/￥/g, '¥');\n\t} catch {\n\t\treturn `${minor} ${code}`.trim();\n\t}\n})}catch(e){}</script>\n</main><footer>FOOT</footer></body></html>";
test('a projection body without preview_checkout renders exactly the pre-preview bytes', async () => {
  const grid = await serveNative('native-old-shape-grid', { shell, path: '/shop', projection: nativeOk(product) });
  const detail = await serveNative('native-old-shape-detail', { shell, path: '/shop/reef-tee', projection: nativeOk(product) });
  assert.equal(nativeAddressBefore(grid.html), OLD_SHAPE_GRID);
  assert.equal(nativeAddressBefore(detail.html), OLD_SHAPE_DETAIL);
});

test('an unknown preview_checkout value renders exactly the pre-preview bytes', async () => {
  for (const value of ['available', '', null, 7, 'LIVE_REFUSED']) {
    const grid = await serveNative('native-unknown-preview-grid', { shell, path: '/shop', projection: withPreview(value, product) });
    const detail = await serveNative('native-unknown-preview-detail', { shell, path: '/shop/reef-tee', projection: withPreview(value, product) });
    assert.equal(nativeAddressBefore(grid.html), OLD_SHAPE_GRID, String(value));
    assert.equal(nativeAddressBefore(detail.html), OLD_SHAPE_DETAIL, String(value));
  }
});

// ── payment rail presentation ───────────────────────────────────────────────────────────────
// The native projection may add, per product, `commerce.rail_refused: "currency"` (no payment
// method of the site can charge the product's currency) and `commerce.checkout_rail` (the method
// the Buy press must name). Both are additive: an answer without them is today's page and today's body.
const CURRENCY_SENTENCE = "This item can't be paid for with this site's payment method.";
const withCommerce = (extra) => ({ ...product, commerce: { ...product.commerce, ...extra } });

test('a rail_refused currency item renders a disabled Buy with the currency sentence and no sold-out label, grid and detail', async () => {
  for (const [name, path] of [['grid', '/shop'], ['detail', '/shop/reef-tee']]) {
    const page = await serveNative(`native-rail-refused-${name}`, { shell, path, projection: nativeOk(withCommerce({ rail_refused: 'currency' })) });
    assert.equal(page.status, 200);
    assert.ok(page.html.includes('<button type="button" class="dc-native-buy" disabled>Buy now</button>'), `${name}: disabled Buy`);
    assert.doesNotMatch(page.html, /data-native-sku="tee-sku"/, `${name}: no actionable control`);
    assert.ok(page.html.includes(`<p data-native-status role="status" class="st-runtime-status" data-ejecta-status-tone="error">${CURRENCY_SENTENCE}</p>`), `${name}: sentence with error tone`);
    assert.doesNotMatch(page.html.split('<script>')[0], />(Sold out|Unavailable)</, `${name}: not a sold-out item`);
  }
});

test('an out-of-stock item that also carries rail_refused still reads sold out, without the currency sentence', async () => {
  const oos = withCommerce({ rail_refused: 'currency', available: 0, status: 'OUT_OF_STOCK' });
  for (const path of ['/shop', '/shop/reef-tee']) {
    const page = await serveNative('native-rail-refused-oos' + path.length, { shell, path, projection: nativeOk(oos) });
    assert.match(page.html, /class="dc-native-buy" disabled>Sold out</, path);
    assert.doesNotMatch(page.html.split('<script>')[0], /payment method/, path);
  }
});

test('an item with both a live_refused preview and rail_refused shows the preview line', async () => {
  for (const path of ['/shop', '/shop/reef-tee']) {
    const page = await serveNative('native-rail-refused-preview' + path.length, { shell, path, projection: withPreview('live_refused', withCommerce({ rail_refused: 'currency' })) });
    assert.ok(page.html.includes('class="st-runtime-status" data-ejecta-status-tone="error">This is a preview.'), path);
    assert.doesNotMatch(page.html.split('<script>')[0], /payment method/, path);
  }
});

test('rail_refused with any value other than "currency" is today\'s page', async () => {
  for (const value of ['', 'other', true, 1, null]) {
    const grid = await serveNative('native-rail-unknown-grid', { shell, path: '/shop', projection: nativeOk(withCommerce({ rail_refused: value })) });
    assert.equal(nativeAddressBefore(grid.html), OLD_SHAPE_GRID, String(value));
  }
});

test('Buy on an item with checkout_rail posts payment_rail with that value', async () => {
  const { html } = await serveNative('native-checkout-rail', { shell, path: '/shop/reef-tee', projection: nativeOk(withCommerce({ checkout_rail: 'stripe' })) });
  assert.match(html, /data-native-sku="tee-sku" data-native-rail="stripe"/);
  const respond = async (url) => (url === '/api/cart/items' ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] }) : Response.json({ redirect_url: 'https://pay.example/session' }));
  const plain = driveNativeCheckout(html, respond);
  plain.button.attrs['data-native-rail'] = 'stripe';
  await plain.click();
  const checkout = plain.calls.find((call) => call.url === '/api/checkout');
  assert.deepEqual(JSON.parse(checkout.init.body), { payment_rail: 'stripe' });
  assert.equal(checkout.init.method, 'POST');

  const withLang = driveNativeCheckout(html, respond, { lang: 'en-US' });
  withLang.button.attrs['data-native-rail'] = 'stripe';
  await withLang.click();
  assert.equal(withLang.calls.find((call) => call.url === '/api/checkout').init.body, JSON.stringify({ lang: 'en-US', payment_rail: 'stripe' }));
});

test('without checkout_rail the page and the checkout body are today\'s, byte for byte', async () => {
  for (const extra of [{}, { checkout_rail: '' }, { checkout_rail: 7 }]) {
    const grid = await serveNative('native-no-rail-grid', { shell, path: '/shop', projection: nativeOk(withCommerce(extra)) });
    const detail = await serveNative('native-no-rail-detail', { shell, path: '/shop/reef-tee', projection: nativeOk(withCommerce(extra)) });
    assert.equal(nativeAddressBefore(grid.html), OLD_SHAPE_GRID, JSON.stringify(extra));
    assert.equal(nativeAddressBefore(detail.html), OLD_SHAPE_DETAIL, JSON.stringify(extra));
  }
  const respond = async (url) => (url === '/api/cart/items' ? Response.json({ lines: [{ sku: 'tee-sku', qty: 1 }] }) : Response.json({ redirect_url: 'https://pay.example/session' }));
  const { html } = await serveNative('native-no-rail-body', { shell, path: '/shop/reef-tee', projection: nativeOk(product) });
  const bare = driveNativeCheckout(html, respond);
  await bare.click();
  const first = bare.calls.find((call) => call.url === '/api/checkout');
  assert.equal(first.init.body, undefined, 'no lang and no email: body-less');
  const lang = driveNativeCheckout(html, respond, { lang: 'en-US' });
  await lang.click();
  assert.equal(lang.calls.find((call) => call.url === '/api/checkout').init.body, JSON.stringify({ lang: 'en-US' }));
});

test('a checkout_rail page with no lang and no email still posts only payment_rail, and the C2 conflict line is unchanged', async () => {
  const { html } = await serveNative('native-rail-conflict', { shell, path: '/shop/reef-tee', projection: nativeOk(withCommerce({ checkout_rail: 'stripe' })) });
  const ui = driveNativeCheckout(html, conflictResponder);
  ui.button.attrs['data-native-rail'] = 'stripe';
  await ui.click();
  assert.equal(JSON.stringify(JSON.parse(ui.calls.find((call) => call.url === '/api/checkout').init.body)), '{"payment_rail":"stripe"}');
  assert.equal(ui.status.textContent, 'A checkout is already in progress. Another one cannot be started right now.');
  assert.equal(ui.button.disabled, true);
});
