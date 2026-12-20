// reef#4008 T6: the age gate fails safe, and stays that way.
//   run: node packages/sitetile/age-gate-pin.test.mjs
//
// A page with `age-gate: true` carries a full-screen dialog. Three things together mean that a
// visitor whose browser runs none of the renderer's scripts (blocked, slow, turned off) is ASKED,
// rather than let through:
//   1. the dialog is shown by the stylesheet alone: `.st-age-gate` is a fixed, full-viewport,
//      `display: flex` overlay with no condition on it;
//   2. only two things take it away, and both mean "this visitor confirmed": the dialog's own
//      checkbox being checked (`body:has(#st-age-gate-check:checked)`, which needs no script), and
//      `html[data-age-confirmed]`, which only a script sets;
//   3. the scripts only ever ADD that attribute — after reading the stored confirmation, or on the
//      confirm control — and never remove it, and never touch the dialog itself.
// This file pins all three: in the stylesheet's source, in the scripts' source, and in the pages and
// CSS a real build writes with SCRIPT_BASE unset and set. It changes nothing a page shows.
//
// What it does not see: a rule that hides the dialog without naming it (an ancestor made
// `display: none`, a universal selector), CSS a site's author adds through an embed, and what a
// browser does — a browser without `:has()` and without script cannot confirm at all, which is the
// safe direction and is not tested here.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { headScript } from '../site-runtime/glue.mjs';
import { buildSite, RENDERER_SUBPATH } from '../build/index.mjs';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
const NO_ASTRO_DEPS = !existsSync(join(ASTRO, 'node_modules'))
  && 'SKIPPED — no packages/sitetile/astro/node_modules (postcss and the renderer come from there)';
const fromAstro = (name) => createRequire(join(ASTRO, 'package.json'))(name);
const SITE_CSS = readFileSync(join(ASTRO, 'src/styles/site.css'), 'utf8');
const LAYOUT = readFileSync(join(ASTRO, 'src/layouts/SiteLayout.astro'), 'utf8');
const AGE_GATE_MODULE = readFileSync(join(ENGINE, 'packages/site-runtime/src/age-gate.js'), 'utf8');

const GATE = /\.st-age-gate(?![\w-])/;           // the dialog itself, not .st-age-gate-modal and friends
const CONFIRMED = ['body:has(#st-age-gate-check:checked) .st-age-gate', 'html[data-age-confirmed] .st-age-gate'];

/** Does this declaration take an element off the screen or out of reach? */
function hides(prop, value) {
  const v = value.replace(/\s*!important\s*$/i, '').trim().toLowerCase();
  if (prop === 'display') return v === 'none' || v === 'contents';
  if (prop === 'visibility') return v === 'hidden' || v === 'collapse';
  if (prop === 'content-visibility') return v === 'hidden';
  if (prop === 'opacity') return /^(0|0?\.0+|0%)$/.test(v);
  if (prop === 'pointer-events') return v === 'none';
  if (prop === 'z-index') return /^-/.test(v);
  if (prop === 'position') return v !== 'fixed';
  if (prop === 'inset' || prop === 'top' || prop === 'right' || prop === 'bottom' || prop === 'left') return !/^0(px|%)?$/.test(v);
  if (prop === 'width' || prop === 'height' || prop === 'max-width' || prop === 'max-height') return /^0(px|%)?$/.test(v);
  if (prop === 'clip' || prop === 'clip-path' || prop === 'transform' || prop === 'translate' || prop === 'scale' || prop === 'mask' || prop === 'filter') return v !== 'none';
  return false;
}

/**
 * What is wrong with how `css` treats the age gate; empty when nothing is.
 * @param {string} css
 * @param {object} postcss
 */
function ageGateProblems(css, postcss) {
  const problems = [];
  let base = null;
  const hiders = [];
  // A rule applies always unless something around it can switch it off. `@layer` only orders rules;
  // every other at-rule (@media, @supports, @container, …) is a condition.
  const conditional = (rule) => {
    for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) if (p.type !== 'atrule' || p.name !== 'layer') return true;
    return false;
  };
  postcss.parse(css).walkRules((rule) => {
    for (const raw of rule.selectors) {
      const sel = raw.replace(/\s+/g, ' ').trim();
      if (!GATE.test(sel)) continue;
      // the rule is about the dialog only when the dialog is the selector's subject (its last compound)
      const subject = sel.split(/[ >+~]/).pop();
      if (!GATE.test(subject)) continue;
      const decls = [];
      rule.walkDecls((d) => { decls.push([d.prop.toLowerCase(), d.value]); });
      if (sel === '.st-age-gate' && !conditional(rule)) { base = Object.fromEntries(decls); continue; }
      for (const [prop, value] of decls) if (hides(prop, value)) hiders.push({ sel, prop, value, conditional: conditional(rule) });
    }
  });
  if (!base) problems.push('no unconditional `.st-age-gate` rule: the dialog is not shown by the stylesheet alone');
  else {
    if (base.display !== 'flex') problems.push(`.st-age-gate: display is ${JSON.stringify(base.display)}, not "flex"`);
    if (base.position !== 'fixed') problems.push(`.st-age-gate: position is ${JSON.stringify(base.position)}, not "fixed"`);
    if (base.inset !== '0') problems.push(`.st-age-gate: inset is ${JSON.stringify(base.inset)}, not "0"`);
    if (!base['z-index'] || /^-/.test(base['z-index'])) problems.push('.st-age-gate: no z-index above the page');
    if (!base.background || /^(none|transparent|initial|unset)$/.test(base.background)) problems.push('.st-age-gate: no backdrop colour');
    for (const [prop, value] of Object.entries(base)) if (hides(prop, value)) problems.push(`.st-age-gate: ${prop}: ${value} takes the dialog away by default`);
  }
  for (const h of hiders) {
    if (!CONFIRMED.includes(h.sel) || h.conditional) problems.push(`${h.sel} { ${h.prop}: ${h.value} } takes the dialog away without a confirmation`);
  }
  for (const want of CONFIRMED) {
    if (!hiders.some((h) => h.sel === want && h.prop === 'display' && h.value === 'none')) problems.push(`missing: ${want} { display: none }`);
  }
  return problems;
}

// ── 1 and 2: the stylesheet ────────────────────────────────────────────────────────────────────────

test('T6: site.css shows the dialog by default and hides it only for the two confirmations', { skip: NO_ASTRO_DEPS }, () => {
  assert.deepEqual(ageGateProblems(SITE_CSS, fromAstro('postcss')), []);
});

test('T6 control: each way of losing the default, or of adding a way out, is reported', { skip: NO_ASTRO_DEPS }, () => {
  const postcss = fromAstro('postcss');
  const without = (text) => { assert.ok(SITE_CSS.includes(text), `site.css no longer has ${text}`); return SITE_CSS.replace(text, ''); };
  const cases = [
    ['display: flex deleted from the default rule', without('z-index: calc(var(--rf-preview-z, 0) + var(--rf-z-overlay)); display: flex;') + ''],
    ['the default rule deleted', SITE_CSS.replace(/^\.st-age-gate \{[^}]*\}$/m, '')],
    ['a plain rule that hides it', SITE_CSS + '\n.st-age-gate { display: none; }\n'],
    ['a rule that hides it under another condition', SITE_CSS + '\nhtml[data-theme="dark"] .st-age-gate { visibility: hidden; }\n'],
    ['a rule that hides it for narrow screens', SITE_CSS + '\n@media (max-width: 600px) { .st-age-gate { display: none; } }\n'],
    ['a rule that makes it see-through to clicks', SITE_CSS + '\nbody .st-age-gate { pointer-events: none; }\n'],
    ['a rule that fades it out', SITE_CSS + '\n.st-main ~ .st-age-gate { opacity: 0; }\n'],
    ['a confirmation that only applies in a media query', SITE_CSS + '\n@media print { html[data-age-confirmed] .st-age-gate { opacity: 0; } }\n'],
    ['one of the two confirmations deleted', without('html[data-age-confirmed] .st-age-gate { display: none; }')],
  ];
  for (const [what, css] of cases) {
    assert.notEqual(css, SITE_CSS, `${what}: the scratch copy is the original`);
    assert.ok(ageGateProblems(css, postcss).length > 0, `not reported: ${what}`);
  }
  // rules about the dialog's parts are not rules about the dialog
  assert.deepEqual(ageGateProblems(SITE_CSS + '\n.st-age-gate-note { display: none; }\n.st-age-gate .st-age-gate-check { opacity: 0; }\n', postcss), []);
});

// ── 3: the scripts only add the attribute ──────────────────────────────────────────────────────────

/** The inline scripts the layout writes for the gate when SCRIPT_BASE is unset: the <script> blocks
 *  of SiteLayout.astro that are given the gate's key. */
function layoutGateScripts() {
  const out = [];
  const open = '<script is:inline define:vars={{ k: ageGate.key }}>';
  for (let i = LAYOUT.indexOf(open); i >= 0; i = LAYOUT.indexOf(open, i + 1)) out.push(LAYOUT.slice(i + open.length, LAYOUT.indexOf('</script>', i)));
  return out;
}

test('T6: every script that knows the gate only ever adds data-age-confirmed', () => {
  const inline = layoutGateScripts();
  assert.equal(inline.length, 2, 'the layout has two inline gate scripts (before first paint, and the confirm control)');
  const scripts = [['head.js', headScript()], ['age-gate.js', AGE_GATE_MODULE], ...inline.map((t, i) => [`SiteLayout.astro inline gate script #${i + 1}`, t])];
  for (const [name, text] of scripts) {
    assert.ok(text.includes("setAttribute('data-age-confirmed'"), `${name} never sets the attribute: is it still a gate script?`);
    assert.ok(!/removeAttribute\(\s*['"]data-age-confirmed/.test(text), `${name} removes data-age-confirmed`);
    assert.ok(!/toggleAttribute\(|dataset\.ageConfirmed|delete\s/.test(text), `${name} changes the attribute some other way`);
    // the dialog is named nowhere: the scripts know the checkbox and the confirm control only
    assert.deepEqual((text.match(/st-age-gate[\w-]*/g) || []).filter((m) => m !== 'st-age-gate-check'), [], `${name} names the dialog`);
    assert.ok(!/\.hidden\s*=|\.remove\(\)|style\.display|classList/.test(text), `${name} hides or removes an element`);
  }
});

/** Run head.js against a page whose <head> data block is `data`; returns the attributes it set on <html>. */
function runHead(data, session) {
  const attrs = {};
  const head = { querySelector: () => ({ textContent: JSON.stringify(data) }) };
  class Document {}
  Object.defineProperty(Document.prototype, 'head', { get() { return head; } });
  const document = Object.assign(new Document(), {
    documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { attrs[`removed:${k}`] = true; } },
    addEventListener() {}, removeEventListener() {}, getElementById: () => null, querySelector: () => null,
  });
  vm.runInNewContext(headScript(), { Document, document, window: {}, navigator: {}, sessionStorage: session, localStorage: { getItem: () => null } });
  return attrs;
}

test('T6: head.js marks the page confirmed only when this gate\'s own stored value is exactly "1"', () => {
  const store = (o) => ({ getItem: (k) => (Object.hasOwn(o, k) ? o[k] : null), setItem() {} });
  const data = { ageGateKey: 'gate-key' };
  assert.deepEqual(runHead(data, store({ 'gate-key': '1' })), { 'data-age-confirmed': '' });
  for (const [what, session] of [
    ['nothing stored', store({})],
    ['another gate\'s confirmation', store({ 'other-key': '1' })],
    ['a stored value that is not "1"', store({ 'gate-key': 'true' })],
    ['storage that throws', { getItem() { throw new Error('denied'); }, setItem() {} }],
  ]) {
    assert.deepEqual(runHead(data, session), {}, `${what}: the page must stay unconfirmed`);
  }
  // no gate on the page: nothing is set whatever is stored
  assert.deepEqual(runHead({ themeToggle: false }, store({ 'gate-key': '1' })), {});
});

// ── The pages and the CSS a real build writes ──────────────────────────────────────────────────────

async function buildGated(label, scriptBase) {
  const root = mkdtempSync(join(tmpdir(), `t6-${label}-`));
  const irDir = join(root, 'ir');
  const outDir = join(root, 'out');
  mkdirSync(irDir, { recursive: true });
  writeFileSync(join(irDir, '_site.md'), ['---', 'title: Gated Site', 'nav: Home /', 'color-scheme: toggle', 'age-gate: true', 'age-gate-key: gated-key', '---', ''].join('\n'));
  writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Home\n---\n\nGated words.\n');
  const prev = process.env.SCRIPT_BASE;
  if (scriptBase) process.env.SCRIPT_BASE = scriptBase; else delete process.env.SCRIPT_BASE;
  try {
    const res = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://site.example' });
    assert.equal(res.code, 0, `astro build failed (${label})`);
  } finally {
    if (prev === undefined) delete process.env.SCRIPT_BASE; else process.env.SCRIPT_BASE = prev;
  }
  return outDir;
}

for (const [label, scriptBase] of [['SCRIPT_BASE unset', ''], ['SCRIPT_BASE set', 'https://scripts.example.net/corals']]) {
  test(`T6: a built gated page asks by default (${label})`, { skip: NO_ASTRO_DEPS }, async () => {
    const out = await buildGated(scriptBase ? 'set' : 'unset', scriptBase);
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    const { parse } = fromAstro('parse5');
    const doc = parse(html);
    const all = [];
    (function walk(n) { if (n.tagName) all.push(n); for (const c of n.childNodes || []) walk(c); })(doc);
    const attr = (el, name) => el.attrs.find((a) => a.name === name)?.value;
    const classed = (name) => all.filter((el) => (attr(el, 'class') ?? '').split(/\s+/).includes(name));

    const root = all.find((el) => el.tagName === 'html');
    assert.equal(attr(root, 'data-age-confirmed'), undefined, 'the page is written already confirmed');
    const gates = classed('st-age-gate');
    assert.equal(gates.length, 1, 'exactly one dialog');
    const gate = gates[0];
    assert.equal(gate.parentNode.tagName, 'body', 'the dialog is a child of <body>, where no ancestor rule can hide it');
    assert.equal(attr(gate, 'role'), 'dialog');
    for (const off of ['hidden', 'style', 'inert', 'aria-hidden']) assert.equal(attr(gate, off), undefined, `the dialog is written with ${off}`);
    const box = all.filter((el) => attr(el, 'id') === 'st-age-gate-check');
    assert.equal(box.length, 1, 'exactly one confirm checkbox');
    assert.equal(attr(box[0], 'type'), 'checkbox');
    assert.equal(attr(box[0], 'checked'), undefined, 'the confirm checkbox is written checked');
    assert.equal(all.filter((el) => attr(el, 'data-age-gate-confirm') !== undefined).length, 1, 'exactly one confirm control');

    // every stylesheet the page gets: its <style> elements and the files under /_astro/
    let css = all.filter((el) => el.tagName === 'style').map((el) => el.childNodes.map((c) => c.value ?? '').join('')).join('\n');
    const dir = join(out, '_astro');
    if (existsSync(dir)) for (const n of readdirSync(dir)) if (n.endsWith('.css')) css += '\n' + readFileSync(join(dir, n), 'utf8');
    assert.ok(GATE.test(css), 'the built CSS has no rule for the dialog');
    assert.deepEqual(ageGateProblems(css, fromAstro('postcss')), []);
  });
}
