import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// A catalogue read refused with 403 {error:"checkout_module_not_activated"} means the shop is not
// taking payments: the shop page says that sentence, on both storefront sources. Every other
// failure keeps the answer it had.

const here = path.dirname(fileURLToPath(import.meta.url));
const temp = mkdtempSync(path.join(os.tmpdir(), 'native-checkout-off-shop-'));
const contract = path.join(temp, 'contract.json');
writeFileSync(contract, JSON.stringify({
  bindingName: 'RSP',
  forward: [{ match: 'prefix', value: '/api/', methods: ['GET', 'POST'] }],
  verdictEndpoint: { version: 2, path: '/seam/site-verdict-v2', param: 'path' },
  onBindingMissing: { status: 503, cacheControl: 'private, no-store' },
}));
const out = path.join(temp, 'worker.mjs');
execFileSync('node', [path.join(here, 'emit-shop-function.mjs'), '--api-contract', contract, '--site-id', 'site-off',
  '--storefronts', JSON.stringify([{ path: '/shop', source: 'native' }, { path: '/store', source: 'provider', provider: 'stripe' }]),
  '--api', 'https://api.example.test', '--out', out], { stdio: 'pipe' });
const worker = (await import(pathToFileURL(out).href)).default;

const LOCALES = {
  'en-US': { lang: 'en', shop: 'Shop', sentence: 'This shop is not taking payments yet.' },
  'ja-JP': { lang: 'ja-JP', shop: 'ショップ', sentence: 'このショップはまだ支払いを受け付けていないため、現在ご購入いただけません。' },
  'zh-TW': { lang: 'zh-Hant', shop: '商店', sentence: '這家店還在準備收款，目前無法購買。' },
  'zh-CN': { lang: 'zh-Hans', shop: '商店', sentence: '这家店还在准备收款，目前无法购买。' },
};
const page = (lang, main) => `<!doctype html><html lang="${lang}"><head><title>Donor</title></head><body><header>NAV</header><main class="own-main">${main}</main><footer>FOOT</footer></body></html>`;
const CORAL = '<div data-dynamic-coral="square-shop" data-cart="1" data-detail-base="/store"></div>';
const AUTHORED = `<section class="own-intro">INTRO</section>${CORAL}<nav class="own-categories">CATEGORIES</nav>`;
const section = (source, { shop, sentence }) => `<div class="st-runtime"><section data-storefront-source="${source}" data-storefront-state="not-open"><h1>${shop}</h1><p>${sentence}</p></section></div>`;
const UNAVAILABLE = '<section data-storefront-source="native" data-storefront-state="unavailable"><h1>Storefront unavailable</h1><p>Please try again later.</p></section>';

const refusal = () => Response.json({ error: 'checkout_module_not_activated' }, { status: 403 });
const OTHER_ANSWERS = {
  'a 403 with another error': () => Response.json({ error: 'forbidden' }, { status: 403 }),
  'a 500': () => Response.json({ error: 'server_error' }, { status: 500 }),
  'a 500 carrying the refusal body': () => Response.json({ error: 'checkout_module_not_activated' }, { status: 500 }),
  'a 403 that is not JSON': () => new Response('checkout_module_not_activated', { status: 403 }),
  'a thrown read': () => { throw new Error('read failed'); },
};

async function native(url, shell, answer) {
  const response = await worker.fetch(new Request('https://site.example.test' + url), {
    ASSETS: { fetch: async () => (shell === null ? new Response('missing', { status: 404 }) : new Response(shell)) },
    RSP: { fetch: async () => answer() },
  });
  return { status: response.status, html: await response.text() };
}

// The provider grid reads the catalogue over global fetch: the Site's own host first, then --api.
async function provider(main, { lang = 'en', own = refusal, api = refusal } = {}) {
  const shell = page(lang, main);
  const puts = [];
  const waited = [];
  const reads = [];
  const realFetch = globalThis.fetch;
  const hadCaches = 'caches' in globalThis;
  const realCaches = globalThis.caches;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    reads.push(url.origin);
    return url.origin === 'https://site.example.test' ? own() : api();
  };
  Object.defineProperty(globalThis, 'caches', { configurable: true, writable: true, value: { default: { match: async () => undefined, put: async (key) => { puts.push(key.url); } } } });
  try {
    const response = await worker.fetch(new Request('https://site.example.test/store'), { ASSETS: { fetch: async () => new Response(shell) } }, { waitUntil: (p) => waited.push(p) });
    const html = await response.text();
    await Promise.all(waited);
    return { status: response.status, html, shell, puts, reads };
  } finally {
    globalThis.fetch = realFetch;
    if (hadCaches) Object.defineProperty(globalThis, 'caches', { configurable: true, writable: true, value: realCaches });
    else delete globalThis.caches;
  }
}

for (const [locale, expected] of Object.entries(LOCALES)) {
  for (const [name, url] of [['grid', '/shop'], ['product page', '/shop/tee']]) {
    test(`the native ${name} says the shop is not taking payments when checkout is off, in ${locale}`, async () => {
      const { status, html } = await native(url, page(expected.lang, 'OWN'), refusal);
      assert.equal(status, 503);
      assert.equal(html, page(expected.lang, `\n${section('native', expected)}\n`));
    });
  }

  test(`the provider grid says the shop is not taking payments when checkout is off, in ${locale}`, async () => {
    const { status, html } = await provider(AUTHORED, { lang: expected.lang });
    assert.equal(status, 200);
    assert.ok(html.includes(section('provider', expected)));
  });
}

for (const [name, answer] of Object.entries(OTHER_ANSWERS)) {
  test(`${name} keeps the native grid and product page unavailable`, async () => {
    for (const url of ['/shop', '/shop/tee']) {
      const { status, html } = await native(url, page('en', 'OWN'), answer);
      assert.equal(status, 503);
      assert.equal(html, page('en', `\n<div class="st-runtime">${UNAVAILABLE}</div>\n`));
    }
  });
}

test('without a donor shell the refusal keeps the unavailable document', async () => {
  for (const url of ['/shop', '/shop/tee']) {
    const { status, html } = await native(url, null, refusal);
    assert.equal(status, 503);
    assert.equal(html, `<!doctype html><main>${UNAVAILABLE}</main>`);
  }
});

test('on a provider grid the sentence takes the authored coral div, mounts no coral and writes no edge cache entry', async () => {
  const { status, html, shell, puts, reads } = await provider(AUTHORED);
  assert.equal(status, 200);
  assert.equal(html, shell.replace(CORAL, section('provider', LOCALES['en-US'])));
  assert.deepEqual(puts, []);
  assert.deepEqual(reads, ['https://site.example.test', 'https://api.example.test']);
});

test('on a provider grid with no coral div the sentence takes <main>, mounts no coral and writes no edge cache entry', async () => {
  const { status, html, puts } = await provider('OWN');
  assert.equal(status, 200);
  assert.equal(html, page('en', `\n${section('provider', LOCALES['en-US'])}\n`));
  assert.deepEqual(puts, []);
});

test('the refusal from either provider catalogue attempt is enough when the other brings nothing', async () => {
  const spaFallback = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
  const thrown = OTHER_ANSWERS['a thrown read'];
  for (const attempts of [{ own: spaFallback, api: refusal }, { own: thrown, api: refusal }, { own: refusal, api: thrown }, { own: refusal, api: OTHER_ANSWERS['a 500'] }]) {
    const { html } = await provider(AUTHORED, attempts);
    assert.ok(html.includes(section('provider', LOCALES['en-US'])));
  }
});

test('a catalogue from the second provider attempt is drawn although the first was refused', async () => {
  const catalogue = () => Response.json({ items: [{ variation_id: 'V1', slug: 'tee', name: 'Tee', display_price: 5, currency: 'USD' }] });
  const { html, puts } = await provider(AUTHORED, { api: catalogue });
  assert.match(html, /dc-square-shop-layout/);
  assert.doesNotMatch(html, /data-storefront-state="not-open"/);
  assert.equal(puts.length, 1);
});

for (const name of ['a 403 with another error', 'a 500', 'a 500 carrying the refusal body', 'a 403 that is not JSON', 'a thrown read']) {
  test(`${name} from the provider catalogue serves the shell with its mounted coral`, async () => {
    const answer = OTHER_ANSWERS[name];
    const { status, html, puts } = await provider(AUTHORED, { own: answer, api: answer });
    assert.equal(status, 200);
    assert.match(html, /data-dynamic-coral="square-shop"[^>]*data-payment-rail="stripe"/);
    assert.match(html, /\/corals\/square-shop\/v0\/square-shop\.js/);
    assert.match(html, /INTRO[\s\S]*CATEGORIES/);
    assert.doesNotMatch(html, /data-storefront-state/);
    assert.deepEqual(puts, []);
  });
}
