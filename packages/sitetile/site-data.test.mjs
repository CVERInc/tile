// T2-1 (reef#4008): the <head> rf-site-data JSON block and head.js (appbar switch, theme
// no-flash, age-gate no-flash), emitted only when SCRIPT_BASE is set.
//   run: node packages/sitetile/site-data.test.mjs
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import {
  SITE_DATA_ID, SITE_DATA_SELECTOR, RUNTIME_VERSION, buildSiteData, serializeSiteData,
} from './astro/src/lib/site-data.mjs';
import { ENTRIES } from '../site-runtime/entries.mjs';
import { buildRuntime, checkClassic, esbuildAvailable, headScript } from '../site-runtime/build.mjs';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
const NO_ASTRO_DEPS = !existsSync(join(ASTRO, 'node_modules'))
  && 'SKIPPED — no packages/sitetile/astro/node_modules';
const NO_ESBUILD = !esbuildAvailable() && 'SKIPPED — no esbuild';
const requireFromAstro = createRequire(join(ASTRO, 'package.json'));
const SCRIPT_BASE = 'https://scripts.example.net/corals';

let runtimeBuildPromise = null;
const builtRuntimeDir = () => (runtimeBuildPromise ??= (async () => {
  const outDir = join(mkdtempSync(join(tmpdir(), 't2-runtime-')), 'out');
  await buildRuntime({ outDir, commit: 'test000' });
  return outDir;
})());

/** Execute an already-built ESM entry (with its flat ./chunk-*.js siblings) in an isolated vm context. */
async function runBuiltModule(entryName, globals) {
  const outDir = await builtRuntimeDir();
  const esbuild = requireFromAstro('esbuild');
  const res = await esbuild.build({
    entryPoints: [join(outDir, entryName)],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    write: false,
    logLevel: 'silent',
  });
  vm.runInNewContext(res.outputFiles[0].text, globals);
}

// ── site-data.mjs (pure) ─────────────────────────────────────────────────────────────────────────

test('buildSiteData includes only active, validated fields and returns null when empty', () => {
  assert.equal(SITE_DATA_ID, 'rf-site-data');
  assert.equal(SITE_DATA_SELECTOR, 'script#rf-site-data[type="application/json"]');
  assert.match(RUNTIME_VERSION, /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/);

  assert.equal(buildSiteData({}), null);
  assert.equal(buildSiteData({ appbar: false, themeToggle: false, ageGateKey: '', canonicalRedirect: [], locales: [] }), null);
  assert.deepEqual(
    buildSiteData({ appbar: true, themeToggle: true, ageGateKey: 'site:age' }),
    { appbar: true, themeToggle: true, ageGateKey: 'site:age' },
  );
  assert.deepEqual(
    buildSiteData({ canonicalRedirect: ['p', 'cat', 'bad-param', '../x', ''] }),
    { canonicalRedirect: ['p', 'cat'] },
  );
  assert.deepEqual(
    buildSiteData({ locales: ['en-us', 'zh-tw'], defaultLocale: 'en-us' }),
    { locales: ['en-us', 'zh-tw'], defaultLocale: 'en-us' },
  );
  // locales without defaultLocale (or vice versa) is omitted
  assert.equal(buildSiteData({ locales: ['en-us'], defaultLocale: '' }), null);
  assert.equal(buildSiteData({ locales: [], defaultLocale: 'en-us' }), null);
});

test('serializeSiteData escapes HTML script breakers and round-trips via JSON.parse', () => {
  assert.equal(serializeSiteData(null), '');
  assert.equal(serializeSiteData({}), '');
  const hostile = { ageGateKey: '</script><script>alert(1)</script><!-- -->\u2028\u2029' };
  const raw = serializeSiteData(hostile);
  assert.ok(!raw.includes('<'), 'raw JSON must not contain `<`');
  assert.ok(!raw.includes('>'), 'raw JSON must not contain `>`');
  assert.ok(!raw.includes('\u2028') && !raw.includes('\u2029'), 'raw JSON must escape line separators');
  assert.deepEqual(JSON.parse(raw), hostile);
});

// ── head.js classic runtime entry ────────────────────────────────────────────────────────────────

function runHead({ headJson = null, bodyJson = null, standalone = false, iosStandalone = false, narrow = false, dark = false, local = {}, session = {}, htmlAttrs = {} } = {}) {
  const attrs = new Map(Object.entries(htmlAttrs));
  const queries = [];
  const headEl = headJson === null ? null : { textContent: headJson };
  const bodyEl = bodyJson === null ? null : { textContent: bodyJson };
  const document = {
    head: {
      querySelector(sel) {
        queries.push(['head', sel]);
        return sel === SITE_DATA_SELECTOR ? headEl : null;
      },
    },
    getElementById(id) {
      queries.push(['doc-id', id]);
      return id === SITE_DATA_ID ? (headEl || bodyEl) : null;
    },
    querySelector(sel) {
      queries.push(['doc', sel]);
      return headEl || bodyEl;
    },
    documentElement: {
      setAttribute(k, v) { attrs.set(k, v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      dataset: { ageGateKey: 'forged-from-html', rfSiteData: '{"ageGateKey":"forged"}' },
    },
  };
  const matchMedia = (q) => ({
    matches: (q.includes('standalone') && standalone)
      || (q.includes('max-width: 64rem') && narrow)
      || (q.includes('prefers-color-scheme: dark') && dark),
  });
  const localStorage = { getItem: (k) => (Object.hasOwn(local, k) ? local[k] : null) };
  const sessionStorage = { getItem: (k) => (Object.hasOwn(session, k) ? session[k] : null) };
  const navigator = { standalone: iosStandalone };
  const window = { matchMedia };
  const ctx = { window, document, matchMedia, localStorage, sessionStorage, navigator };
  vm.runInNewContext(headScript(), ctx);
  return { attrs, queries };
}

test('head.js is a classic runtime entry and compiles without import/export', () => {
  const entry = ENTRIES.find((e) => e.name === 'head.js');
  assert.ok(entry, 'head.js must be in ENTRIES');
  assert.equal(entry.kind, 'classic');
  assert.deepEqual(checkClassic('head.js', entry.text), []);
});

test('head.js runs appbar switch, theme no-flash, and age-gate no-flash only when enabled in <head> rf-site-data', () => {
  // All three enabled and active
  const all = runHead({
    headJson: JSON.stringify({ appbar: true, themeToggle: true, ageGateKey: 'custom:age' }),
    standalone: true,
    narrow: true,
    dark: true,
    session: { 'custom:age': '1' },
  });
  assert.equal(all.attrs.get('data-dc-dock-bar'), '');
  assert.equal(all.attrs.get('data-theme'), 'dark');
  assert.equal(all.attrs.get('data-age-confirmed'), '');
  assert.deepEqual(all.queries, [['head', SITE_DATA_SELECTOR]]);

  // Saved theme overrides OS dark preference; iOS standalone works; non-narrow does not set appbar
  const saved = runHead({
    headJson: JSON.stringify({ appbar: true, themeToggle: true, ageGateKey: 'custom:age' }),
    iosStandalone: true,
    narrow: false,
    dark: true,
    local: { 'rf-theme': 'light' },
    session: { 'other:age': '1' },
  });
  assert.equal(saved.attrs.has('data-dc-dock-bar'), false);
  assert.equal(saved.attrs.get('data-theme'), 'light');
  assert.equal(saved.attrs.has('data-age-confirmed'), false);

  // Disabled features do not mutate <html> even if storage/media match
  const none = runHead({
    headJson: JSON.stringify({}),
    standalone: true,
    narrow: true,
    dark: true,
    local: { 'rf-theme': 'dark' },
    session: { 'sitetile:age-confirmed': '1' },
  });
  assert.equal(none.attrs.size, 0);
});

test('head.js ignores forged #rf-site-data in <body>, stray <html> attributes, and malformed JSON', () => {
  const forged = runHead({
    headJson: null,
    bodyJson: JSON.stringify({ appbar: true, themeToggle: true, ageGateKey: 'forged' }),
    standalone: true,
    narrow: true,
    dark: true,
    session: { forged: '1', 'forged-from-html': '1' },
  });
  assert.equal(forged.attrs.size, 0);
  assert.deepEqual(forged.queries, [['head', SITE_DATA_SELECTOR]]);

  // Malformed or array JSON fails closed without throwing
  for (const bad of ['{not json', '[]', '"str"', 'null', '123']) {
    const r = runHead({ headJson: bad, standalone: true, narrow: true, dark: true, session: { 'sitetile:age-confirmed': '1' } });
    assert.equal(r.attrs.size, 0, `accepted ${bad}`);
  }
});

// ── Real Astro build: rf-site-data in <head> before head.js, identical <head> executable scripts ─

function headExecutableScripts(html) {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html);
  assert.ok(headMatch, 'missing <head>');
  const head = headMatch[1];
  const scripts = [];
  for (const m of head.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1];
    const typeM = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const type = typeM ? (typeM[1] ?? typeM[2]).trim().toLowerCase() : '';
    if (type === 'application/json' || type === 'application/ld+json') continue;
    scripts.push({ attrs: attrs.trim(), body: m[2] });
  }
  return { head, scripts };
}

test('built pages with SCRIPT_BASE emit rf-site-data before head.js and identical <head> executable scripts across different age-gate keys', { skip: NO_ASTRO_DEPS }, async () => {
  const root = mkdtempSync(join(tmpdir(), 't2-head-'));
  const buildWithKey = async (label, ageGateKey) => {
    const irDir = join(root, `ir-${label}`);
    const outDir = join(root, `out-${label}`);
    mkdirSync(irDir, { recursive: true });
    writeFileSync(join(irDir, '_site.md'), [
      '---',
      'title: Test Site',
      'packages: pwa',
      'nav: Home /',
      'color-scheme: toggle',
      'age-gate: true',
      `age-gate-key: ${ageGateKey}`,
      '---',
      '',
    ].join('\n'));
    writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Home\n---\n\nHello.\n');
    const prev = process.env.SCRIPT_BASE;
    process.env.SCRIPT_BASE = SCRIPT_BASE;
    try {
      const res = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://site.example' });
      assert.equal(res.code, 0, `astro build failed for ${label}`);
    } finally {
      if (prev === undefined) delete process.env.SCRIPT_BASE;
      else process.env.SCRIPT_BASE = prev;
    }
    return readFileSync(join(outDir, 'index.html'), 'utf8');
  };

  const htmlA = await buildWithKey('a', 'gate-alpha');
  const htmlB = await buildWithKey('b', 'gate-beta');
  const a = headExecutableScripts(htmlA);
  const b = headExecutableScripts(htmlB);

  const expectedSrc = `${SCRIPT_BASE}/site-runtime/${RUNTIME_VERSION}/head.js`;
  assert.deepEqual(a.scripts, [{ attrs: `src="${expectedSrc}"`, body: '' }]);
  assert.deepEqual(b.scripts, a.scripts);

  const dataRe = /<script\s+type="application\/json"\s+id="rf-site-data">([\s\S]*?)<\/script>/;
  const dataA = dataRe.exec(a.head);
  const dataB = dataRe.exec(b.head);
  assert.ok(dataA && dataB, 'rf-site-data block missing from <head>');
  assert.ok(dataA.index < a.head.indexOf(expectedSrc), 'rf-site-data must appear before head.js');
  assert.deepEqual(JSON.parse(dataA[1]), { appbar: true, themeToggle: true, ageGateKey: 'gate-alpha' });
  assert.deepEqual(JSON.parse(dataB[1]), { appbar: true, themeToggle: true, ageGateKey: 'gate-beta' });
});

// ── T2-2: age-gate.js persistence module ─────────────────────────────────────────────────────────

function allExecutableScripts(html) {
  const scripts = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1];
    const typeM = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const type = typeM ? (typeM[1] ?? typeM[2]).trim().toLowerCase() : '';
    if (type === 'application/json' || type === 'application/ld+json') continue;
    scripts.push({ attrs: attrs.trim(), body: m[2] });
  }
  return scripts;
}

async function runAgeGate({ headJson = null, bodyJson = null, hasConfirm = true } = {}) {
  const listeners = new Map();
  const attrs = new Map();
  const stored = new Map();
  const queries = [];
  const checkbox = { checked: false };
  const confirmEl = {
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
  };
  const headEl = headJson === null ? null : { textContent: headJson };
  const bodyEl = bodyJson === null ? null : { textContent: bodyJson };
  const document = {
    head: {
      querySelector(sel) {
        queries.push(['head', sel]);
        return sel === SITE_DATA_SELECTOR ? headEl : null;
      },
    },
    getElementById(id) {
      queries.push(['doc-id', id]);
      if (id === 'st-age-gate-check') return checkbox;
      return id === SITE_DATA_ID ? (headEl || bodyEl) : null;
    },
    querySelector(sel) {
      queries.push(['doc', sel]);
      if (sel === '[data-age-gate-confirm]') return hasConfirm ? confirmEl : null;
      return headEl || bodyEl;
    },
    documentElement: {
      setAttribute(k, v) { attrs.set(k, v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      dataset: { ageGateKey: 'forged-from-html' },
    },
  };
  const sessionStorage = {
    setItem(k, v) { stored.set(k, String(v)); },
    getItem(k) { return stored.has(k) ? stored.get(k) : null; },
  };
  await runBuiltModule('age-gate.js', { window: {}, document, sessionStorage });
  return { listeners, attrs, stored, checkbox, queries };
}

test('T2-2: age-gate.js is a module runtime entry and persists confirmation from <head> rf-site-data', { skip: NO_ESBUILD }, async () => {
  const entry = ENTRIES.find((e) => e.name === 'age-gate.js');
  assert.ok(entry, 'age-gate.js must be in ENTRIES');
  assert.equal(entry.kind, 'module');

  // Click persists under the key from <head> rf-site-data
  const clickRun = await runAgeGate({ headJson: JSON.stringify({ ageGateKey: 'custom:gate' }) });
  assert.ok(clickRun.listeners.get('click')?.length === 1);
  clickRun.listeners.get('click')[0]();
  assert.equal(clickRun.stored.get('custom:gate'), '1');
  assert.equal(clickRun.attrs.get('data-age-confirmed'), '');

  // Enter and Space check the box, preventDefault, and persist; Escape does nothing
  for (const key of ['Enter', ' ']) {
    const kRun = await runAgeGate({ headJson: JSON.stringify({ ageGateKey: 'custom:kb' }) });
    let prevented = false;
    kRun.listeners.get('keydown')[0]({ key, preventDefault() { prevented = true; } });
    assert.equal(prevented, true, key);
    assert.equal(kRun.checkbox.checked, true, key);
    assert.equal(kRun.stored.get('custom:kb'), '1', key);
    assert.equal(kRun.attrs.get('data-age-confirmed'), '', key);
  }
  const escRun = await runAgeGate({ headJson: JSON.stringify({ ageGateKey: 'custom:kb' }) });
  let escPrevented = false;
  escRun.listeners.get('keydown')[0]({ key: 'Escape', preventDefault() { escPrevented = true; } });
  assert.equal(escPrevented, false);
  assert.equal(escRun.checkbox.checked, false);
  assert.equal(escRun.stored.size, 0);

  // Forged #rf-site-data in <body> or missing ageGateKey in <head> is ignored
  const forged = await runAgeGate({ headJson: null, bodyJson: JSON.stringify({ ageGateKey: 'forged' }) });
  assert.equal(forged.listeners.size, 0);
  assert.equal(forged.stored.size, 0);
  assert.deepEqual(forged.queries, [['head', SITE_DATA_SELECTOR]]);
});

test('T2-2: built age-gate pages with SCRIPT_BASE load age-gate.js and have identical executable scripts across different keys', { skip: NO_ASTRO_DEPS }, async () => {
  const root = mkdtempSync(join(tmpdir(), 't2-agegate-'));
  const buildWithKey = async (label, ageGateKey) => {
    const irDir = join(root, `ir-${label}`);
    const outDir = join(root, `out-${label}`);
    mkdirSync(irDir, { recursive: true });
    writeFileSync(join(irDir, '_site.md'), [
      '---',
      'title: Gate Site',
      'age-gate: true',
      `age-gate-key: ${ageGateKey}`,
      '---',
      '',
    ].join('\n'));
    writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Home\n---\n\nHello.\n');
    const prev = process.env.SCRIPT_BASE;
    process.env.SCRIPT_BASE = SCRIPT_BASE;
    try {
      const res = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://site.example' });
      assert.equal(res.code, 0, `astro build failed for ${label}`);
    } finally {
      if (prev === undefined) delete process.env.SCRIPT_BASE;
      else process.env.SCRIPT_BASE = prev;
    }
    return readFileSync(join(outDir, 'index.html'), 'utf8');
  };

  const htmlA = await buildWithKey('a', 'age-key-one');
  const htmlB = await buildWithKey('b', 'age-key-two');
  const scriptsA = allExecutableScripts(htmlA);
  const scriptsB = allExecutableScripts(htmlB);
  assert.deepEqual(scriptsB, scriptsA, 'executable scripts must be identical across different age-gate keys');

  const expectedAgeGateSrc = `${SCRIPT_BASE}/site-runtime/${RUNTIME_VERSION}/age-gate.js`;
  assert.ok(
    scriptsA.some((s) => s.attrs.includes('type="module"') && s.attrs.includes(`src="${expectedAgeGateSrc}"`) && s.body === ''),
    `expected <script type="module" src="${expectedAgeGateSrc}">`,
  );
  assert.ok(
    !scriptsA.some((s) => s.body.includes('age-key-one') || s.body.includes('data-age-gate-confirm')),
    'inline age-gate persistence script must not be emitted in SCRIPT_BASE mode',
  );
});

// ── T2-3: canonical-redirect.js wrapper module ───────────────────────────────────────────────────

async function runCanonicalRedirect({ href, map, headJson = null, bodyJson = null, preExistingGlobal = undefined } = {}) {
  const origin = 'https://site.example';
  const u = new URL(href, origin);
  const replaced = [];
  const fetched = [];
  const queries = [];
  const headEl = headJson === null ? null : { textContent: headJson };
  const bodyEl = bodyJson === null ? null : { textContent: bodyJson };
  const document = {
    head: {
      querySelector(sel) {
        queries.push(['head', sel]);
        return sel === SITE_DATA_SELECTOR ? headEl : null;
      },
    },
    getElementById(id) {
      queries.push(['doc-id', id]);
      return id === SITE_DATA_ID ? (headEl || bodyEl) : null;
    },
    querySelector(sel) {
      queries.push(['doc', sel]);
      return headEl || bodyEl;
    },
    documentElement: {
      dataset: { canonicalRedirect: '["p"]' },
    },
  };
  const location = {
    origin: u.origin, protocol: u.protocol, pathname: u.pathname, search: u.search, hash: u.hash, href: u.href,
    replace(to) { replaced.push(String(to)); },
  };
  const fetch = async (p) => {
    fetched.push(p);
    return { ok: true, json: async () => map };
  };
  const win = preExistingGlobal === undefined ? {} : { __canonicalRedirect: preExistingGlobal };
  await runBuiltModule('canonical-redirect.js', { window: win, document, location, fetch, URL, URLSearchParams });
  await new Promise((r) => setImmediate(r));
  return { replaced, fetched, queries };
}

test('T2-3: canonical-redirect.js reads <head> rf-site-data, follows same-origin redirects, and ignores forged body data', { skip: NO_ESBUILD }, async () => {
  const entry = ENTRIES.find((e) => e.name === 'canonical-redirect.js');
  assert.ok(entry, 'canonical-redirect.js must be in ENTRIES');
  assert.equal(entry.kind, 'module');

  const map = {
    rules: [
      { param: 'p', template: '/{v}/', lookup: { 42: 'hello-post' } },
      { param: 'evil', template: 'https://other.example/{v}/', lookup: { 1: 'steal' } },
    ],
  };

  // Watched param from <head> rf-site-data redirects
  const hit = await runCanonicalRedirect({
    href: '/?p=42',
    map,
    headJson: JSON.stringify({ canonicalRedirect: ['p', 'evil', 'bad-param!'] }),
  });
  assert.deepEqual(hit.fetched, ['/redirect-map.json']);
  assert.deepEqual(hit.replaced, ['https://site.example/hello-post/']);
  assert.deepEqual(hit.queries, [['head', SITE_DATA_SELECTOR]]);

  // Cross-origin template is still refused by the wrapped module
  const cross = await runCanonicalRedirect({
    href: '/?evil=1',
    map,
    headJson: JSON.stringify({ canonicalRedirect: ['evil'] }),
  });
  assert.deepEqual(cross.fetched, ['/redirect-map.json']);
  assert.deepEqual(cross.replaced, []);

  // Unwatched param skips fetch
  const miss = await runCanonicalRedirect({
    href: '/?tag=news',
    map,
    headJson: JSON.stringify({ canonicalRedirect: ['p'] }),
  });
  assert.deepEqual(miss.fetched, []);
  assert.deepEqual(miss.replaced, []);

  // Forged #rf-site-data in <body> (and pre-existing global) does not trigger fetch or redirect
  const forged = await runCanonicalRedirect({
    href: '/?p=42',
    map,
    headJson: null,
    bodyJson: JSON.stringify({ canonicalRedirect: ['p'] }),
    preExistingGlobal: ['p'],
  });
  assert.deepEqual(forged.fetched, []);
  assert.deepEqual(forged.replaced, []);
  assert.deepEqual(forged.queries, [['head', SITE_DATA_SELECTOR]]);
});

test('T2-3: built pages with SCRIPT_BASE load canonical-redirect.js and have identical executable scripts across different watched params', { skip: NO_ASTRO_DEPS }, async () => {
  const root = mkdtempSync(join(tmpdir(), 't2-canon-'));
  const buildWithParams = async (label, params) => {
    const irDir = join(root, `ir-${label}`);
    const outDir = join(root, `out-${label}`);
    mkdirSync(irDir, { recursive: true });
    writeFileSync(join(irDir, '_site.md'), [
      '---',
      'title: Canon Site',
      `blog-canonical-redirects: ${params}`,
      '---',
      '',
    ].join('\n'));
    writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Home\n---\n\nHello.\n');
    const prev = process.env.SCRIPT_BASE;
    process.env.SCRIPT_BASE = SCRIPT_BASE;
    try {
      const res = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://site.example' });
      assert.equal(res.code, 0, `astro build failed for ${label}`);
    } finally {
      if (prev === undefined) delete process.env.SCRIPT_BASE;
      else process.env.SCRIPT_BASE = prev;
    }
    return readFileSync(join(outDir, 'index.html'), 'utf8');
  };

  const htmlA = await buildWithParams('a', 'p,cat');
  const htmlB = await buildWithParams('b', 'id,m');
  const scriptsA = allExecutableScripts(htmlA);
  const scriptsB = allExecutableScripts(htmlB);
  assert.deepEqual(scriptsB, scriptsA, 'executable scripts must be identical across different canonical-redirect param lists');

  const expectedSrc = `${SCRIPT_BASE}/site-runtime/${RUNTIME_VERSION}/canonical-redirect.js`;
  assert.ok(
    scriptsA.some((s) => s.attrs.includes('type="module"') && s.attrs.includes(`src="${expectedSrc}"`) && s.body === ''),
    `expected <script type="module" src="${expectedSrc}">`,
  );
  assert.ok(
    !scriptsA.some((s) => s.body.includes('__canonicalRedirect')),
    'inline __canonicalRedirect define:vars script must not be emitted in SCRIPT_BASE mode',
  );

  const dataRe = /<script\s+type="application\/json"\s+id="rf-site-data">([\s\S]*?)<\/script>/;
  assert.deepEqual(JSON.parse(dataRe.exec(htmlA)[1]), { canonicalRedirect: ['p', 'cat'] });
  assert.deepEqual(JSON.parse(dataRe.exec(htmlB)[1]), { canonicalRedirect: ['id', 'm'] });
});
