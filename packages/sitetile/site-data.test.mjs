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

function makeMockDocument({ headEl, bodyEl, attrs, queries, checkbox = null, confirmEl = null, links = [], docListeners = null, htmlDataset = {} }) {
  class Document {}
  const headObj = {
    querySelector(sel) {
      queries.push(['head', sel]);
      return sel === SITE_DATA_SELECTOR ? headEl : null;
    },
  };
  const docEl = {
    setAttribute(k, v) { attrs?.set(k, v); },
    getAttribute(k) { return attrs?.has(k) ? attrs.get(k) : null; },
    dataset: htmlDataset,
  };
  const doc = Object.create(Document.prototype);
  Object.defineProperty(Document.prototype, 'head', {
    get() { return this === doc ? headObj : null; },
    configurable: true,
  });
  Object.defineProperty(Document.prototype, 'documentElement', {
    get() { return this === doc ? docEl : null; },
    configurable: true,
  });
  doc.getElementById = (id) => {
    queries.push(['doc-id', id]);
    if (checkbox && id === 'st-age-gate-check') return checkbox;
    return id === SITE_DATA_ID ? (headEl || bodyEl) : null;
  };
  doc.querySelector = (sel) => {
    queries.push(['doc', sel]);
    if (sel === '[data-age-gate-confirm]' || sel === 'label[data-age-gate-confirm]') return confirmEl;
    return headEl || bodyEl;
  };
  doc.querySelectorAll = (sel) => {
    queries.push(['doc-all', sel]);
    return sel === '[data-language-link]' ? links : [];
  };
  if (docListeners) {
    doc.addEventListener = (type, fn) => {
      const list = docListeners.get(type) || [];
      list.push(fn);
      docListeners.set(type, list);
    };
    doc.removeEventListener = (type, fn) => {
      const list = docListeners.get(type);
      if (list) docListeners.set(type, list.filter((x) => x !== fn));
    };
  }
  return { Document, document: doc };
}

function matchesSelector(el, sel) {
  if (!el || !el.tagName) return false;
  const m = /^([a-z0-9-]+)?(?:#([a-zA-Z0-9_-]+))?((?:\.[a-zA-Z0-9_-]+)*)((?:\[[a-zA-Z0-9_-]+(?:="[^"]*")?\])*)$/.exec(sel.trim());
  if (!m) throw new Error(`unsupported test selector: ${sel}`);
  const [, tag, id, classPart, attrPart] = m;
  if (tag && el.tagName !== tag.toLowerCase()) return false;
  if (id && el.getAttribute('id') !== id) return false;
  if (classPart) {
    const classes = new Set((el.getAttribute('class') || '').split(/\s+/).filter(Boolean));
    for (const cm of classPart.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!classes.has(cm[1])) return false;
    }
  }
  if (attrPart) {
    for (const am of attrPart.matchAll(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g)) {
      const val = el.getAttribute(am[1]);
      if (val === null) return false;
      if (am[2] !== undefined && val !== am[2]) return false;
    }
  }
  return true;
}

/**
 * Build a parse5-backed DOM that models HTML's `[LegacyOverrideBuiltIns]` named-property override
 * on `Document` (`<form name="head">`, `<img name="head">`, `<iframe name="head">`, etc. shadow
 * `document.head` as own properties on the document instance while `Document.prototype`'s `head`
 * getter still returns the real `<head>`), plus event bubbling, `closest()`, and native
 * `<label for="...">` checkbox activation.
 */
function createDomFromHtml(html) {
  const { parse: parseHtml } = requireFromAstro('parse5');
  const ast = parseHtml(html);

  const makeEventTarget = (getParent) => {
    const map = new Map();
    return {
      addEventListener(type, fn) {
        const list = map.get(type) || [];
        if (!list.includes(fn)) list.push(fn);
        map.set(type, list);
      },
      removeEventListener(type, fn) {
        const list = map.get(type);
        if (list) map.set(type, list.filter((x) => x !== fn));
      },
      dispatchEvent(ev) {
        const event = {
          type: ev.type,
          key: ev.key,
          target: this,
          defaultPrevented: false,
          preventDefault() { this.defaultPrevented = true; },
        };
        let cur = this;
        while (cur) {
          const list = cur._listeners?.get(event.type);
          if (list) for (const fn of [...list]) fn.call(cur, event);
          cur = cur._getParent ? cur._getParent() : null;
        }
        return event;
      },
      _listeners: map,
      _getParent: getParent,
    };
  };

  let doc;
  const wrap = (node, parent) => {
    if (node.nodeName === '#text') return { nodeType: 3, value: node.value || '', parentNode: parent };
    if (!node.tagName) {
      const children = [];
      for (const c of node.childNodes || []) children.push(wrap(c, null));
      return { children };
    }
    const attrs = new Map((node.attrs || []).map((a) => [a.name, a.value]));
    const children = [];
    const el = Object.assign(makeEventTarget(() => el.parentNode || doc), {
      nodeType: 1,
      tagName: node.tagName.toLowerCase(),
      parentNode: parent,
      childNodes: children,
      checked: attrs.has('checked'),
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      removeAttribute(k) { attrs.delete(k); },
      matches(sel) { return matchesSelector(el, sel); },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      closest(sel) {
        let cur = el;
        while (cur && cur.nodeType === 1) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.childNodes || []) {
            if (c.nodeType !== 1) continue;
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      click() {
        // Native HTML `<label for="id">` toggles the associated checkbox before/with click.
        if (el.tagName === 'label') {
          const targetId = el.getAttribute('for');
          if (targetId) {
            const box = doc.getElementById(targetId);
            if (box && box.tagName === 'input' && box.getAttribute('type') === 'checkbox') {
              box.checked = !box.checked;
            }
          }
        }
        return el.dispatchEvent({ type: 'click' });
      },
    });
    Object.defineProperty(el, 'textContent', {
      get() {
        const walk = (n) => (n.nodeType === 3 ? n.value : (n.childNodes || []).map(walk).join(''));
        return walk(el);
      },
      configurable: true,
    });
    for (const c of node.childNodes || []) children.push(wrap(c, el));
    return el;
  };

  const root = wrap(ast, null);
  const findFirst = (nodes, tag) => {
    for (const n of nodes) {
      if (n.nodeType === 1 && n.tagName === tag) return n;
      const hit = findFirst(n.childNodes || [], tag);
      if (hit) return hit;
    }
    return null;
  };
  const htmlEl = findFirst(root.children, 'html');
  const headEl = findFirst(root.children, 'head');
  const bodyEl = findFirst(root.children, 'body');

  class Document {}
  Object.defineProperty(Document.prototype, 'head', {
    get() { return this === doc ? headEl : null; },
    configurable: true,
  });
  Object.defineProperty(Document.prototype, 'documentElement', {
    get() { return this === doc ? htmlEl : null; },
    configurable: true,
  });
  Object.defineProperty(Document.prototype, 'body', {
    get() { return this === doc ? bodyEl : null; },
    configurable: true,
  });

  doc = Object.assign(Object.create(Document.prototype), makeEventTarget(() => null), {
    querySelector(sel) { return htmlEl ? htmlEl.querySelector(sel) : null; },
    querySelectorAll(sel) { return htmlEl ? htmlEl.querySelectorAll(sel) : []; },
    getElementById(id) {
      const walk = (n) => {
        for (const c of n.childNodes || []) {
          if (c.nodeType !== 1) continue;
          if (c.getAttribute('id') === id) return c;
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return htmlEl ? walk(htmlEl) : null;
    },
  });
  if (htmlEl) htmlEl.parentNode = null;

  // HTML Living Standard `[LegacyOverrideBuiltIns]` named properties on Document:
  // `<embed>`, `<form>`, `<iframe>`, `<img>`, `<object>` with a `name` attribute shadow
  // inherited getters like `document.head` and `document.documentElement`.
  const NAMED_TAGS = new Set(['embed', 'form', 'iframe', 'img', 'object']);
  const named = new Map();
  const collectNamed = (n) => {
    for (const c of n.childNodes || []) {
      if (c.nodeType !== 1) continue;
      if (NAMED_TAGS.has(c.tagName)) {
        const name = c.getAttribute('name');
        if (name) {
          const list = named.get(name) || [];
          list.push(c);
          named.set(name, list);
        }
      }
      collectNamed(c);
    }
  };
  if (htmlEl) collectNamed(htmlEl);
  for (const [name, els] of named) {
    Object.defineProperty(doc, name, {
      value: els.length === 1 ? els[0] : Object.assign([...els], { item: (i) => els[i] ?? null }),
      configurable: true,
      enumerable: false,
    });
  }

  return { Document, document: doc, htmlEl, headEl, bodyEl };
}

function runHead({ headJson = null, bodyJson = null, standalone = false, iosStandalone = false, narrow = false, dark = false, local = {}, session = {}, htmlAttrs = {} } = {}) {
  const attrs = new Map(Object.entries(htmlAttrs));
  const queries = [];
  const headEl = headJson === null ? null : { textContent: headJson };
  const bodyEl = bodyJson === null ? null : { textContent: bodyJson };
  const docListeners = new Map();
  const { Document, document } = makeMockDocument({
    headEl,
    bodyEl,
    attrs,
    queries,
    docListeners,
    htmlDataset: { ageGateKey: 'forged-from-html', rfSiteData: '{"ageGateKey":"forged"}' },
  });
  const matchMedia = (q) => ({
    matches: (q.includes('standalone') && standalone)
      || (q.includes('max-width: 64rem') && narrow)
      || (q.includes('prefers-color-scheme: dark') && dark),
  });
  const localStorage = { getItem: (k) => (Object.hasOwn(local, k) ? local[k] : null) };
  const sessionStorage = { getItem: (k) => (Object.hasOwn(session, k) ? session[k] : null) };
  const navigator = { standalone: iosStandalone };
  const window = { matchMedia };
  const ctx = { window, document, Document, matchMedia, localStorage, sessionStorage, navigator };
  vm.runInNewContext(headScript(), ctx);
  return { attrs, queries, docListeners };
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
  const { Document, document } = makeMockDocument({
    headEl,
    bodyEl,
    attrs,
    queries,
    checkbox,
    confirmEl: hasConfirm ? confirmEl : null,
    htmlDataset: { ageGateKey: 'forged-from-html' },
  });
  const sessionStorage = {
    setItem(k, v) { stored.set(k, String(v)); },
    getItem(k) { return stored.has(k) ? stored.get(k) : null; },
  };
  await runBuiltModule('age-gate.js', { window: {}, document, Document, sessionStorage });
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
  const { Document, document } = makeMockDocument({
    headEl,
    bodyEl,
    queries,
    htmlDataset: { canonicalRedirect: '["p"]' },
  });
  const location = {
    origin: u.origin, protocol: u.protocol, pathname: u.pathname, search: u.search, hash: u.hash, href: u.href,
    replace(to) { replaced.push(String(to)); },
  };
  const fetch = async (p) => {
    fetched.push(p);
    return { ok: true, json: async () => map };
  };
  const win = preExistingGlobal === undefined ? {} : { __canonicalRedirect: preExistingGlobal };
  await runBuiltModule('canonical-redirect.js', { window: win, document, Document, location, fetch, URL, URLSearchParams });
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

// ── T2-4: language-chooser.js module + full T2 forged-data test ──────────────────────────────────

function makeLangLink({ locale, href = null, noHome = false }) {
  const attrs = new Map([['data-locale', locale]]);
  if (href !== null) attrs.set('href', href);
  if (noHome) attrs.set('data-no-home', '');
  const liAttrs = new Map(noHome ? [['hidden', ''], ['style', 'display:none']] : []);
  const li = {
    attrs: liAttrs,
    removeAttribute(k) { liAttrs.delete(k); },
  };
  return {
    attrs,
    parentNode: li,
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    setAttribute(k, v) { attrs.set(k, String(v)); },
  };
}

async function runLanguageChooser({ search = '', headJson = null, bodyJson = null, links = [] } = {}) {
  const queries = [];
  const docListeners = new Map();
  const headEl = headJson === null ? null : { textContent: headJson };
  const bodyEl = bodyJson === null ? null : { textContent: bodyJson };
  const win = {
    location: {
      origin: 'https://site.example',
      href: `https://site.example/language/${search}`,
      search,
    },
  };
  const { Document, document } = makeMockDocument({
    headEl,
    bodyEl,
    queries,
    links,
    docListeners,
  });
  await runBuiltModule('language-chooser.js', { window: win, document, Document, URL, URLSearchParams });
  return { links, queries, docListeners, win };
}

test('T2-4: language-chooser.js reads <head> rf-site-data, rewrites ?return=/?has=, enforces same-origin, and ignores forged body data', { skip: NO_ESBUILD }, async () => {
  const entry = ENTRIES.find((e) => e.name === 'language-chooser.js');
  assert.ok(entry, 'language-chooser.js must be in ENTRIES');
  assert.equal(entry.kind, 'module');

  const headJson = JSON.stringify({ locales: ['en-us', 'zh-tw', 'ja-jp'], defaultLocale: 'en-us' });

  // Strips source locale prefix (/zh-tw/about/ -> /about/) and re-prefixes target locales; reveals data-no-home when in ?has=
  const links = [
    makeLangLink({ locale: 'en-us', href: '/' }),
    makeLangLink({ locale: 'zh-tw', href: '/zh-tw/' }),
    makeLangLink({ locale: 'ja-jp', noHome: true }),
  ];
  const r = await runLanguageChooser({ search: '?return=/zh-tw/about/&has=en-us,ja-jp', headJson, links });
  assert.equal(links[0].getAttribute('href'), '/about/');
  assert.equal(links[1].getAttribute('href'), '/zh-tw/'); // not in ?has= -> falls back to locale home
  assert.equal(links[2].getAttribute('href'), '/ja-jp/about/');
  assert.equal(links[2].parentNode.attrs.has('hidden'), false);
  assert.equal(links[2].parentNode.attrs.has('style'), false);
  assert.ok(r.docListeners.get('astro:page-load')?.length === 1);

  // Same-origin enforcement (reef#1910): refuses //, /\, locale-stripped //, tab-split //
  for (const badReturn of ['//other.example/x', '/\\other.example/x', '/zh-tw//other.example/x', '/\t/other.example/x']) {
    const safeLinks = [
      makeLangLink({ locale: 'en-us', href: '/' }),
      makeLangLink({ locale: 'zh-tw', href: '/zh-tw/' }),
    ];
    await runLanguageChooser({ search: `?return=${encodeURIComponent(badReturn)}`, headJson, links: safeLinks });
    assert.equal(safeLinks[0].getAttribute('href'), '/', `default row accepted ${JSON.stringify(badReturn)}`);
  }

  // Forged #rf-site-data in <body> is ignored when <head> has none
  const forgedLinks = [makeLangLink({ locale: 'en-us', href: '/' }), makeLangLink({ locale: 'fr-fr', href: '/fr-fr/' })];
  const forged = await runLanguageChooser({
    search: '?return=/about/',
    headJson: null,
    bodyJson: JSON.stringify({ locales: ['en-us', 'fr-fr'], defaultLocale: 'fr-fr' }),
    links: forgedLinks,
  });
  assert.equal(forgedLinks[0].getAttribute('href'), '/');
  assert.equal(forgedLinks[1].getAttribute('href'), '/fr-fr/');
  assert.deepEqual(forged.queries, [['head', SITE_DATA_SELECTOR]]);
});

test('T2-4: built /language pages with SCRIPT_BASE load language-chooser.js and have identical executable scripts across different locale sets', { skip: NO_ASTRO_DEPS }, async () => {
  const root = mkdtempSync(join(tmpdir(), 't2-lang-'));
  const buildLang = async (label, localesLine, extraLocale) => {
    const irDir = join(root, `ir-${label}`);
    const outDir = join(root, `out-${label}`);
    mkdirSync(irDir, { recursive: true });
    writeFileSync(join(irDir, '_site.md'), [
      '---',
      'title: Multi Site',
      `locales: ${localesLine}`,
      '---',
      '',
    ].join('\n'));
    writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Home\nlang: en-US\n---\n\nHello.\n');
    writeFileSync(join(irDir, `${extraLocale}.md`), `---\nsitetile-page: ${extraLocale}\ntitle: Home 2\nlang: ${extraLocale}\n---\n\nHi.\n`);
    const prev = process.env.SCRIPT_BASE;
    process.env.SCRIPT_BASE = SCRIPT_BASE;
    try {
      const res = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://site.example' });
      assert.equal(res.code, 0, `astro build failed for ${label}`);
    } finally {
      if (prev === undefined) delete process.env.SCRIPT_BASE;
      else process.env.SCRIPT_BASE = prev;
    }
    return readFileSync(join(outDir, 'language/index.html'), 'utf8');
  };

  const htmlA = await buildLang('a', 'en-US, zh-TW', 'zh-tw');
  const htmlB = await buildLang('b', 'en-US, ja-JP', 'ja-jp');
  const scriptsA = allExecutableScripts(htmlA);
  const scriptsB = allExecutableScripts(htmlB);
  assert.deepEqual(scriptsB, scriptsA, 'executable scripts on /language must be identical across different locale sets');

  const expectedSrc = `${SCRIPT_BASE}/site-runtime/${RUNTIME_VERSION}/language-chooser.js`;
  assert.ok(
    scriptsA.some((s) => s.attrs.includes('type="module"') && s.attrs.includes(`src="${expectedSrc}"`) && s.body === ''),
    `expected <script type="module" src="${expectedSrc}">`,
  );
  assert.ok(
    !scriptsA.some((s) => s.body.includes('var LOCS=') || s.body.includes('[data-language-link]')),
    'inline language chooser script must not be emitted in SCRIPT_BASE mode',
  );

  const dataRe = /<script\s+type="application\/json"\s+id="rf-site-data">([\s\S]*?)<\/script>/;
  assert.deepEqual(JSON.parse(dataRe.exec(htmlA)[1]), { locales: ['en-us', 'zh-tw'], defaultLocale: 'en-us' });
  assert.deepEqual(JSON.parse(dataRe.exec(htmlB)[1]), { locales: ['en-us', 'ja-jp'], defaultLocale: 'en-us' });
});

test('T2 forged-data (6.4 / F1): <form name="head">, <img name="head">, and <iframe name="head"> shadow document.head, yet all four T2 scripts read only the real <head>', { skip: NO_ASTRO_DEPS }, async () => {
  const root = mkdtempSync(join(tmpdir(), 't2-forged-'));
  const buildWithEmbed = async (label, forgedEmbed) => {
    const irDir = join(root, `ir-${label}`);
    const outDir = join(root, `out-${label}`);
    mkdirSync(irDir, { recursive: true });
    writeFileSync(join(irDir, '_site.md'), [
      '---',
      'title: Forged Test Site',
      'packages: pwa',
      'nav: Home /',
      'locales: en-US, zh-TW',
      'color-scheme: toggle',
      'age-gate: true',
      'age-gate-key: real:age-key',
      'blog-canonical-redirects: p',
      `embed: ${forgedEmbed}`,
      '---',
      '',
    ].join('\n'));
    writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Home\nlang: en-US\n---\n\nHello.\n');
    writeFileSync(join(irDir, 'zh-tw.md'), '---\nsitetile-page: zh-tw\ntitle: Home ZH\nlang: zh-TW\n---\n\nHi.\n');

    const prev = process.env.SCRIPT_BASE;
    process.env.SCRIPT_BASE = SCRIPT_BASE;
    try {
      const res = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://site.example' });
      assert.equal(res.code, 0, `astro build failed for ${label}`);
    } finally {
      if (prev === undefined) delete process.env.SCRIPT_BASE;
      else process.env.SCRIPT_BASE = prev;
    }
    return outDir;
  };

  const forgedPayload = '{"appbar":false,"themeToggle":false,"ageGateKey":"forged-key","canonicalRedirect":["evil"],"locales":["en-us","fr-fr"],"defaultLocale":"fr-fr"}';
  const variants = [
    {
      label: 'form',
      shadowTag: 'form',
      embed: [
        '<html data-age-gate-key="forged-html" data-rf-site-data=\'{"ageGateKey":"forged-html"}\'>',
        '<body data-age-gate-key="forged-body">',
        `<form name="head"><script type="application/json" id="rf-site-data">${forgedPayload}</script></form>`,
      ].join(''),
    },
    {
      label: 'img',
      shadowTag: 'img',
      embed: `<img name="head" alt=""><script type="application/json" id="rf-site-data">${forgedPayload}</script>`,
    },
    {
      label: 'iframe',
      shadowTag: 'iframe',
      embed: `<iframe name="head"></iframe><script type="application/json" id="rf-site-data">${forgedPayload}</script>`,
    },
  ];

  for (const v of variants) {
    const outDir = await buildWithEmbed(v.label, v.embed);
    const indexHtml = readFileSync(join(outDir, 'index.html'), 'utf8');
    const langHtml = readFileSync(join(outDir, 'language/index.html'), 'utf8');

    // Positive controls on the parsed DOM: named-property override actually replaces document.head!
    const dom = createDomFromHtml(indexHtml);
    assert.equal(dom.document.head.tagName, v.shadowTag, `${v.label}: positive control — document.head must be shadowed by <${v.shadowTag} name="head">`);
    assert.equal(
      Object.getOwnPropertyDescriptor(dom.Document.prototype, 'head').get.call(dom.document),
      dom.headEl,
      `${v.label}: Document.prototype head getter must return real <head>`,
    );
    if (v.label === 'form') {
      assert.equal(dom.htmlEl.getAttribute('data-age-gate-key'), 'forged-html', 'positive control: HTML5 merges stray <html> attrs');
      assert.equal(dom.bodyEl.getAttribute('data-age-gate-key'), 'forged-body', 'positive control: HTML5 merges stray <body> attrs');
      assert.equal(
        JSON.parse(dom.document.head.querySelector(SITE_DATA_SELECTOR).textContent).ageGateKey,
        'forged-key',
        'positive control: shadowed document.head.querySelector returns forged payload',
      );
    }

    // 1. head.js reads real <head> even when document.head is shadowed
    {
      const d = createDomFromHtml(indexHtml);
      const matchMedia = (q) => ({
        matches: q.includes('standalone') || q.includes('max-width: 64rem') || q.includes('prefers-color-scheme: dark'),
      });
      const stored = new Map([['real:age-key', '1']]);
      const sessionStorage = { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, val) => stored.set(k, String(val)) };
      const localStorage = { getItem: () => null };
      vm.runInNewContext(headScript(), {
        window: { matchMedia },
        document: d.document,
        Document: d.Document,
        matchMedia,
        localStorage,
        sessionStorage,
        navigator: { standalone: false },
      });
      assert.equal(d.htmlEl.getAttribute('data-dc-dock-bar'), '', `${v.label}: head.js appbar`);
      assert.equal(d.htmlEl.getAttribute('data-theme'), 'dark', `${v.label}: head.js theme`);
      assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), '', `${v.label}: head.js age-gate`);
    }

    // 2. age-gate.js stores real:age-key, never forged-key
    {
      const d = createDomFromHtml(indexHtml);
      const stored = new Map();
      const sessionStorage = { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, val) => stored.set(k, String(val)) };
      await runBuiltModule('age-gate.js', { window: {}, document: d.document, Document: d.Document, sessionStorage });
      const confirmBtn = d.document.querySelector('[data-age-gate-confirm]');
      assert.ok(confirmBtn, `${v.label}: confirm button missing in built HTML`);
      confirmBtn.click();
      assert.equal(stored.get('real:age-key'), '1', `${v.label}: age-gate must persist real:age-key`);
      assert.equal(stored.has('forged-key'), false, `${v.label}: age-gate must not persist forged-key`);
      assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), '', `${v.label}: age-gate sets data-age-confirmed`);
    }

    // 3. canonical-redirect.js follows real ?p=42 and ignores forged ?evil=1
    {
      const map = { rules: [{ param: 'evil', template: '/evil-{v}/' }, { param: 'p', template: '/real-{v}/' }] };
      const runCanon = async (href) => {
        const d = createDomFromHtml(indexHtml);
        const u = new URL(href, 'https://site.example');
        const replaced = [];
        const fetched = [];
        const location = {
          origin: u.origin, protocol: u.protocol, pathname: u.pathname, search: u.search, hash: u.hash, href: u.href,
          replace(to) { replaced.push(String(to)); },
        };
        const fetch = async (p) => { fetched.push(p); return { ok: true, json: async () => map }; };
        await runBuiltModule('canonical-redirect.js', { window: {}, document: d.document, Document: d.Document, location, fetch, URL, URLSearchParams });
        await new Promise((r) => setImmediate(r));
        return { replaced, fetched };
      };
      const forgedHit = await runCanon('/?evil=1');
      assert.deepEqual(forgedHit.fetched, [], `${v.label}: forged param ?evil=1 must not fetch`);
      assert.deepEqual(forgedHit.replaced, [], `${v.label}: forged param ?evil=1 must not redirect`);
      const realHit = await runCanon('/?p=42');
      assert.deepEqual(realHit.replaced, ['https://site.example/real-42/'], `${v.label}: real param ?p=42 must redirect`);
    }

    // 4. language-chooser.js rewrites /language/?return=/zh-tw/about/ using real locales (not forged fr-fr)
    {
      const d = createDomFromHtml(langHtml);
      assert.equal(d.document.head.tagName, v.shadowTag, `${v.label}: /language/ positive control — document.head shadowed`);
      const search = '?return=/zh-tw/about/';
      const win = { location: { origin: 'https://site.example', href: `https://site.example/language/${search}`, search } };
      await runBuiltModule('language-chooser.js', { window: win, document: d.document, Document: d.Document, URL, URLSearchParams });
      const links = d.document.querySelectorAll('[data-language-link]');
      const byLocale = Object.fromEntries(links.map((a) => [a.getAttribute('data-locale'), a.getAttribute('href')]));
      assert.equal(byLocale['en-us'], '/about/', `${v.label}: en-us link must strip zh-tw using real defaultLocale`);
      assert.equal(byLocale['zh-tw'], '/zh-tw/about/', `${v.label}: zh-tw link must preserve /zh-tw/about/`);
    }
  }
});

test('T2-2 (F2): age-gate confirm made while age-gate.js module is delayed or blocked (click, Enter, Space) is still remembered', { skip: NO_ASTRO_DEPS }, async () => {
  const root = mkdtempSync(join(tmpdir(), 't2-f2-'));
  const irDir = join(root, 'ir');
  const outDir = join(root, 'out');
  mkdirSync(irDir, { recursive: true });
  writeFileSync(join(irDir, '_site.md'), [
    '---',
    'title: Delayed Gate Site',
    'age-gate: true',
    'age-gate-key: delayed:key',
    '---',
    '',
  ].join('\n'));
  writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Home\n---\n\nHello.\n');

  const prev = process.env.SCRIPT_BASE;
  process.env.SCRIPT_BASE = SCRIPT_BASE;
  try {
    const res = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://site.example' });
    assert.equal(res.code, 0, 'astro build failed');
  } finally {
    if (prev === undefined) delete process.env.SCRIPT_BASE;
    else process.env.SCRIPT_BASE = prev;
  }

  const html = readFileSync(join(outDir, 'index.html'), 'utf8');
  const makeStorage = (init = []) => {
    const map = new Map(init);
    return {
      map,
      api: {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
      },
    };
  };
  const runHeadOn = (d, storage) => {
    const matchMedia = () => ({ matches: false });
    vm.runInNewContext(headScript(), {
      window: { matchMedia },
      document: d.document,
      Document: d.Document,
      matchMedia,
      localStorage: { getItem: () => null },
      sessionStorage: storage.api,
      navigator: { standalone: false },
    });
  };

  // Case 1: User clicks confirm BEFORE age-gate.js arrives; confirmation is persisted immediately
  // and survives a simulated navigation / reload even if age-gate.js never arrives before leaving.
  {
    const d = createDomFromHtml(html);
    const storage = makeStorage();
    runHeadOn(d, storage);

    const confirmBtn = d.document.querySelector('[data-age-gate-confirm]');
    const checkbox = d.document.getElementById('st-age-gate-check');
    assert.ok(confirmBtn && checkbox);

    // Click while age-gate.js is still in flight (not yet executed)
    confirmBtn.click();
    assert.equal(checkbox.checked, true, 'native label click checks #st-age-gate-check');
    assert.equal(storage.map.get('delayed:key'), '1', 'click before age-gate.js arrives must persist sessionStorage key');
    assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), '', 'click before age-gate.js arrives must set data-age-confirmed');

    // Now age-gate.js arrives late — must not throw and must keep state intact
    await runBuiltModule('age-gate.js', { window: {}, document: d.document, Document: d.Document, sessionStorage: storage.api });
    assert.equal(storage.map.get('delayed:key'), '1');

    // Next page load (fresh DOM, same sessionStorage): head.js reveals pre-paint
    const next = createDomFromHtml(html);
    runHeadOn(next, storage);
    assert.equal(next.htmlEl.getAttribute('data-age-confirmed'), '', 'next page must stay confirmed');
  }

  // Case 2: User presses Enter or Space on confirm BEFORE age-gate.js arrives
  for (const key of ['Enter', ' ']) {
    const d = createDomFromHtml(html);
    const storage = makeStorage();
    runHeadOn(d, storage);

    const confirmBtn = d.document.querySelector('[data-age-gate-confirm]');
    const checkbox = d.document.getElementById('st-age-gate-check');
    const ev = confirmBtn.dispatchEvent({ type: 'keydown', key });
    assert.equal(ev.defaultPrevented, true, `${JSON.stringify(key)}: must preventDefault`);
    assert.equal(checkbox.checked, true, `${JSON.stringify(key)}: must check #st-age-gate-check`);
    assert.equal(storage.map.get('delayed:key'), '1', `${JSON.stringify(key)}: must persist sessionStorage key before age-gate.js arrives`);
    assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), '', `${JSON.stringify(key)}: must set data-age-confirmed`);

    const next = createDomFromHtml(html);
    runHeadOn(next, storage);
    assert.equal(next.htmlEl.getAttribute('data-age-confirmed'), '', `${JSON.stringify(key)}: next page must stay confirmed`);
  }
});

test('T2-2 (F3): only the platform age-gate confirm label can store confirmation; owner controls and Decline store nothing', { skip: NO_ASTRO_DEPS }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 't2-f3-'));
  const irDir = join(root, 'ir');
  const outDir = join(root, 'out');
  mkdirSync(irDir, { recursive: true });
  const ownerEmbed = [
    '<a id="owner-confirm-link" href="#fake" data-age-gate-confirm>Fake confirm</a>',
    '<div data-age-gate-confirm><input id="owner-input" type="text"></div>',
    '<label id="owner-for-label" for="st-age-gate-check">Fake label</label>',
    '<label id="owner-second-label" data-age-gate-confirm>Fake second label</label>',
  ].join('');
  writeFileSync(join(irDir, '_site.md'), [
    '---',
    'title: Owner Control Isolation Site',
    'age-gate: true',
    'age-gate-key: real:key',
    `embed: '${ownerEmbed}'`,
    '---',
    '',
  ].join('\n'));
  writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Home\n---\n\nHello.\n');

  const prev = process.env.SCRIPT_BASE;
  process.env.SCRIPT_BASE = SCRIPT_BASE;
  try {
    const res = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://site.example' });
    assert.equal(res.code, 0, 'astro build failed');
  } finally {
    if (prev === undefined) delete process.env.SCRIPT_BASE;
    else process.env.SCRIPT_BASE = prev;
  }

  const html = readFileSync(join(outDir, 'index.html'), 'utf8');
  const makeStorage = () => {
    const map = new Map();
    return {
      map,
      api: {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
      },
    };
  };
  const runHeadOn = (d, storage) => {
    const matchMedia = () => ({ matches: false });
    vm.runInNewContext(headScript(), {
      window: { matchMedia },
      document: d.document,
      Document: d.Document,
      matchMedia,
      localStorage: { getItem: () => null },
      sessionStorage: storage.api,
      navigator: { standalone: false },
    });
  };

  await t.test('Route A row 1: owner <a data-age-gate-confirm> click stores nothing', () => {
    const d = createDomFromHtml(html);
    const storage = makeStorage();
    runHeadOn(d, storage);
    const ownerLink = d.document.getElementById('owner-confirm-link');
    assert.ok(ownerLink);
    ownerLink.click();
    assert.equal(storage.map.size, 0, 'click on owner <a data-age-gate-confirm> must not store confirm');
    assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), null, 'click on owner <a data-age-gate-confirm> must not set data-age-confirmed');
  });

  await t.test('Route A row 2: owner <a data-age-gate-confirm> Enter stores nothing', () => {
    const d = createDomFromHtml(html);
    const storage = makeStorage();
    runHeadOn(d, storage);
    const ownerLink = d.document.getElementById('owner-confirm-link');
    const checkbox = d.document.getElementById('st-age-gate-check');
    const ev = ownerLink.dispatchEvent({ type: 'keydown', key: 'Enter' });
    assert.equal(ev.defaultPrevented, false, 'Enter on owner <a data-age-gate-confirm> must not preventDefault');
    assert.equal(checkbox.checked, false, 'Enter on owner <a data-age-gate-confirm> must not check gate box');
    assert.equal(storage.map.size, 0, 'Enter on owner <a data-age-gate-confirm> must not store confirm');
    assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), null);
  });

  await t.test('Route A row 3: owner <div data-age-gate-confirm><input> typing "a b" stores nothing and does not swallow Space', () => {
    const d = createDomFromHtml(html);
    const storage = makeStorage();
    runHeadOn(d, storage);
    const ownerInput = d.document.getElementById('owner-input');
    const checkbox = d.document.getElementById('st-age-gate-check');
    assert.ok(ownerInput);
    const evA = ownerInput.dispatchEvent({ type: 'keydown', key: 'a' });
    const evSpace = ownerInput.dispatchEvent({ type: 'keydown', key: ' ' });
    const evB = ownerInput.dispatchEvent({ type: 'keydown', key: 'b' });
    assert.equal(evA.defaultPrevented, false);
    assert.equal(evSpace.defaultPrevented, false, 'Space in owner <div data-age-gate-confirm><input> must not be swallowed');
    assert.equal(evB.defaultPrevented, false);
    assert.equal(checkbox.checked, false);
    assert.equal(storage.map.size, 0, 'typing in owner <div data-age-gate-confirm><input> must not store confirm');
    assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), null);
  });

  await t.test('Route A extra: second <label data-age-gate-confirm> in owner HTML stores nothing', () => {
    const d = createDomFromHtml(html);
    const storage = makeStorage();
    runHeadOn(d, storage);
    const ownerSecondLabel = d.document.getElementById('owner-second-label');
    assert.ok(ownerSecondLabel);
    ownerSecondLabel.click();
    const evEnter = ownerSecondLabel.dispatchEvent({ type: 'keydown', key: 'Enter' });
    const evSpace = ownerSecondLabel.dispatchEvent({ type: 'keydown', key: ' ' });
    assert.equal(evEnter.defaultPrevented, false);
    assert.equal(evSpace.defaultPrevented, false);
    assert.equal(storage.map.size, 0, 'owner second <label data-age-gate-confirm> must not store confirm');
    assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), null);
  });

  await t.test('Route B row 4: owner <label for="st-age-gate-check"> clicked before age-gate.js arrives stores nothing', async () => {
    const d = createDomFromHtml(html);
    const storage = makeStorage();
    runHeadOn(d, storage);
    const ownerForLabel = d.document.getElementById('owner-for-label');
    const checkbox = d.document.getElementById('st-age-gate-check');
    assert.ok(ownerForLabel && checkbox);
    ownerForLabel.click();
    assert.equal(checkbox.checked, true, 'positive control: native <label for="st-age-gate-check"> checks box');
    assert.equal(storage.map.size, 0, 'owner <label for> click must not store confirm in head.js');
    await runBuiltModule('age-gate.js', { window: {}, document: d.document, Document: d.Document, sessionStorage: storage.api });
    assert.equal(storage.map.size, 0, 'age-gate.js must not store confirm merely because #st-age-gate-check is checked');
    assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), null);
  });

  await t.test('Decline link click and Enter store nothing before and after age-gate.js loads', async () => {
    const d = createDomFromHtml(html);
    const storage = makeStorage();
    runHeadOn(d, storage);
    const decline = d.document.querySelector('.st-age-gate-decline');
    assert.ok(decline, 'decline link missing in built HTML');
    decline.click();
    const evBefore = decline.dispatchEvent({ type: 'keydown', key: 'Enter' });
    assert.equal(evBefore.defaultPrevented, false);
    assert.equal(storage.map.size, 0, 'Decline link before module must store nothing');
    await runBuiltModule('age-gate.js', { window: {}, document: d.document, Document: d.Document, sessionStorage: storage.api });
    decline.click();
    const evAfter = decline.dispatchEvent({ type: 'keydown', key: 'Enter' });
    assert.equal(evAfter.defaultPrevented, false);
    assert.equal(storage.map.size, 0, 'Decline link after module must store nothing');
    assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), null);
  });

  await t.test('head.js uses captured document.querySelector even if body later shadows document.querySelector', () => {
    const d = createDomFromHtml(html);
    const storage = makeStorage();
    runHeadOn(d, storage);
    Object.defineProperty(d.document, 'querySelector', { value: { tagName: 'form' }, configurable: true });
    d.document.getElementById('owner-confirm-link').click();
    assert.equal(storage.map.size, 0, 'owner link must still be rejected when document.querySelector is shadowed');
    const platformBtn = d.htmlEl.querySelector('label[data-age-gate-confirm]');
    platformBtn.click();
    assert.equal(storage.map.get('real:key'), '1', 'platform button must still persist when document.querySelector is shadowed');
  });

  await t.test('Platform button still persists (click, Enter, Space) with modules blocked even after owner elements are clicked', () => {
    for (const mode of ['click', 'Enter', ' ']) {
      const d = createDomFromHtml(html);
      const storage = makeStorage();
      runHeadOn(d, storage);
      // Owner trap clicked first — must not disarm the real listener
      d.document.getElementById('owner-confirm-link').click();
      d.document.querySelector('.st-age-gate-decline').click();
      assert.equal(storage.map.size, 0);

      const platformBtn = d.document.querySelector('label[data-age-gate-confirm]');
      const checkbox = d.document.getElementById('st-age-gate-check');
      assert.ok(platformBtn && platformBtn.getAttribute('id') !== 'owner-second-label');
      if (mode === 'click') {
        platformBtn.click();
      } else {
        const ev = platformBtn.dispatchEvent({ type: 'keydown', key: mode });
        assert.equal(ev.defaultPrevented, true, `platform button ${JSON.stringify(mode)} must preventDefault`);
      }
      assert.equal(checkbox.checked, true, `platform button ${JSON.stringify(mode)} must check gate box`);
      assert.equal(storage.map.get('real:key'), '1', `platform button ${JSON.stringify(mode)} must persist with modules blocked`);
      assert.equal(d.htmlEl.getAttribute('data-age-confirmed'), '', `platform button ${JSON.stringify(mode)} must set data-age-confirmed`);
    }
  });
});
