// The few lines of glue two runtime entries need around code that already exists, and the package's
// own facts (version, pins). Kept apart from build.mjs so that entries.mjs can use it without the
// two importing each other.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPBAR_MEDIA } from '../sitetile/astro/src/lib/appbar.mjs';

export const RUNTIME_DIR = path.dirname(fileURLToPath(import.meta.url));

/** An exact release, `major.minor.patch` — the grammar src/lib/script-base.mjs uses for versions. */
export const EXACT_VERSION = /^(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})$/;

/** This package's version and pins, from its package.json — the one place either is written. */
export function readPackage() {
  const { version, pins } = JSON.parse(fs.readFileSync(path.join(RUNTIME_DIR, 'package.json'), 'utf8'));
  return { version, pins: pins ?? {} };
}

// ── inbox-form.js ────────────────────────────────────────────────────────────────────────────────
// INBOX_FORM_SCRIPT is written to sit INSIDE the form section it drives and finds it through
// `document.currentScript.closest('.st-form-section')`. A module has no currentScript, and one copy
// serves the whole page, so the module walks every inbox form section instead — the sections that
// carry `data-inbox-copy`, which packages/emit/form.mjs writes exactly when it writes the script.
// Only the head and the tail of the text change; the body runs once per section, as the inline
// copies did, and its early `return`s leave that section's turn, as they left that copy's IIFE.
const FORM_HEAD = /^\s*\(\(\) => \{\n\s*const root = document\.currentScript\.closest\('\.st-form-section'\);\n\s*if \(!root\) return;\n/;
const FORM_TAIL = /\n\s*\}\)\(\);\s*$/;

export function inboxFormModule(script) {
  if (typeof script !== 'string' || script.split('document.currentScript').length !== 2) {
    throw new Error('inbox-form: the form script must name document.currentScript exactly once');
  }
  if (!FORM_HEAD.test(script) || !FORM_TAIL.test(script)) {
    throw new Error('inbox-form: the form script no longer opens or closes the way this module rewrites; update glue.mjs with it');
  }
  return script
    .replace(FORM_HEAD, "document.querySelectorAll('.st-form-section[data-inbox-copy]').forEach((root) => {\n")
    .replace(FORM_TAIL, '\n});\n');
}

// ── inbox-bubble-loader.js ───────────────────────────────────────────────────────────────────────
// The layout inlines bubbleLoader with the coral's CHANNEL url (`…/inbox-bubble/v0/…`) taken from
// the build's PLATFORM_ORIGIN. The runtime instead names one EXACT coral version, fixed in this
// release, beside itself in the same registry: `<base>/site-runtime/<v>/` → `<base>/inbox-bubble/
// <pin>/inbox-bubble.js`. The URL is a constant of the file and import.meta.url; nothing on the page
// can choose it. bubbleLoader itself is imported, not copied.
export function bubbleLoaderModule(pin = readPackage().pins['inbox-bubble']) {
  if (typeof pin !== 'string' || !EXACT_VERSION.test(pin)) throw new Error('inbox-bubble-loader: the inbox-bubble pin is not an exact version');
  const rel = JSON.stringify(`../../inbox-bubble/${pin}/inbox-bubble.js`);
  return `import { bubbleLoader } from './inbox-bubble-loader.mjs';\n`
    + `bubbleLoader(new URL(${rel}, import.meta.url).href, window);\n`;
}

// ── head.js ──────────────────────────────────────────────────────────────────────────────────────
// Parser-blocking classic script placed in <head> directly after `<script type="application/json"
// id="rf-site-data">`. Resolves `<head>` through `Document.prototype`'s `head` getter (never
// `document.head`, which `<form name="head">` / `<img name="head">` in `<body>` can shadow once
// body is parsed) and runs the three pre-paint checks (appbar switch, theme no-flash, age-gate
// no-flash) from that <head> block only, never reading document-wide elements or <html>/<body>
// attributes. Also attaches a delegated early-confirm listener for age-gate accepting only events
// inside the first `label[data-age-gate-confirm]` (the platform's own control) so a click or
// Enter/Space made while the deferred `age-gate.js` module is still in flight is remembered.
// Uses APPBAR_MEDIA from lib/appbar.mjs so the breakpoint stays one constant.
export function headScript(media = APPBAR_MEDIA) {
  return `(function () {\n`
    + `  var hdDesc = typeof Document !== 'undefined' && Document.prototype\n`
    + `    ? Object.getOwnPropertyDescriptor(Document.prototype, 'head')\n`
    + `    : null;\n`
    + `  var hd = null;\n`
    + `  if (hdDesc && typeof hdDesc.get === 'function') {\n`
    + `    try { hd = hdDesc.get.call(document); } catch (e) {}\n`
    + `  }\n`
    + `  var el = hd && hd.querySelector('script#rf-site-data[type="application/json"]');\n`
    + `  var data = null;\n`
    + `  if (el) {\n`
    + `    try {\n`
    + `      var parsed = JSON.parse(el.textContent || '');\n`
    + `      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;\n`
    + `    } catch (e) {}\n`
    + `  }\n`
    + `  if (!data) return;\n`
    + `  var own = Object.prototype.hasOwnProperty;\n`
    + `  var root = document.documentElement;\n`
    + `  if (own.call(data, 'appbar') && data.appbar === true) {\n`
    + `    try {\n`
    + `      var m = window.matchMedia;\n`
    + `      var s = (m && m('(display-mode: standalone)').matches) || navigator.standalone === true;\n`
    + `      if (s && m && m(${JSON.stringify(media)}).matches) {\n`
    + `        root.setAttribute('data-dc-dock-bar', '');\n`
    + `      }\n`
    + `    } catch (e) {}\n`
    + `  }\n`
    + `  if (own.call(data, 'themeToggle') && data.themeToggle === true) {\n`
    + `    try {\n`
    + `      var saved = null;\n`
    + `      try { saved = localStorage.getItem('rf-theme'); } catch (e) {}\n`
    + `      var mode = saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');\n`
    + `      root.setAttribute('data-theme', mode);\n`
    + `    } catch (e) {}\n`
    + `  }\n`
    + `  if (own.call(data, 'ageGateKey') && typeof data.ageGateKey === 'string' && data.ageGateKey) {\n`
    + `    var k = data.ageGateKey;\n`
    + `    var confirmed = false;\n`
    + `    try {\n`
    + `      if (sessionStorage.getItem(k) === '1') {\n`
    + `        root.setAttribute('data-age-confirmed', '');\n`
    + `        confirmed = true;\n`
    + `      }\n`
    + `    } catch (e) {}\n`
    + `    if (!confirmed && typeof document.addEventListener === 'function') {\n`
    + `      var getById = document.getElementById;\n`
    + `      var queryFirst = document.querySelector;\n`
    + `      var removeListener = document.removeEventListener;\n`
    + `      var matchConfirm = function (target) {\n`
    + `        if (!target || typeof queryFirst !== 'function') return false;\n`
    + `        var btn = queryFirst.call(document, 'label[data-age-gate-confirm]');\n`
    + `        if (!btn) return false;\n`
    + `        return target === btn\n`
    + `          || (typeof btn.contains === 'function' && btn.contains(target))\n`
    + `          || (typeof target.closest === 'function' && target.closest('label[data-age-gate-confirm]') === btn);\n`
    + `      };\n`
    + `      var ok = function () {\n`
    + `        try { sessionStorage.setItem(k, '1'); } catch (e) {}\n`
    + `        root.setAttribute('data-age-confirmed', '');\n`
    + `        if (typeof removeListener === 'function') {\n`
    + `          removeListener.call(document, 'click', onClick);\n`
    + `          removeListener.call(document, 'keydown', onKey);\n`
    + `        }\n`
    + `      };\n`
    + `      var onClick = function (e) {\n`
    + `        if (matchConfirm(e && e.target)) ok();\n`
    + `      };\n`
    + `      var onKey = function (e) {\n`
    + `        if ((e.key === 'Enter' || e.key === ' ') && matchConfirm(e && e.target)) {\n`
    + `          e.preventDefault();\n`
    + `          var cb = typeof getById === 'function' ? getById.call(document, 'st-age-gate-check') : null;\n`
    + `          if (cb) cb.checked = true;\n`
    + `          ok();\n`
    + `        }\n`
    + `      };\n`
    + `      document.addEventListener('click', onClick);\n`
    + `      document.addEventListener('keydown', onKey);\n`
    + `    }\n`
    + `  }\n`
    + `})();\n`;
}
