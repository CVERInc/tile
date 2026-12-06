// site-data — the <head> JSON data block (`<script type="application/json" id="rf-site-data">`)
// written ONLY when SCRIPT_BASE is set, so per-site values stay out of executable scripts
// (reef#4008 T2).
//
// Readers resolve `<head>` through `Document.prototype`'s `head` getter (never `document.head`
// directly, because `Document` has overriding named properties so `<form name="head">` /
// `<img name="head">` in `<body>` shadow `document.head` once the body is parsed) and query ONLY
// `head.querySelector('script#rf-site-data[type="application/json"]')`, never the whole document
// and never attributes on `<html>` or `<body>`. An HTML parser merges a stray `<html ...>` /
// `<body ...>` tag's attributes onto the real element, and never moves body content into `<head>`,
// where owner bytes reach only as escaped CSS.
import runtimePkg from '../../../../site-runtime/package.json' with { type: 'json' };

export const SITE_DATA_ID = 'rf-site-data';
export const SITE_DATA_SELECTOR = 'script#rf-site-data[type="application/json"]';

const EXACT_VERSION = /^(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})$/;
if (typeof runtimePkg?.version !== 'string' || !EXACT_VERSION.test(runtimePkg.version)) {
  throw new Error('site-data: packages/site-runtime/package.json version is not an exact major.minor.patch');
}
export const RUNTIME_VERSION = runtimePkg.version;

const PARAM_RE = /^[A-Za-z0-9_]+$/;

/**
 * Build the plain per-page data object for `#rf-site-data`, including only active, validated
 * fields. Returns `null` when the page carries none.
 */
export function buildSiteData({
  appbar = false,
  themeToggle = false,
  ageGateKey = '',
  canonicalRedirect = null,
  locales = null,
  defaultLocale = '',
} = {}) {
  const out = {};
  if (appbar === true) out.appbar = true;
  if (themeToggle === true) out.themeToggle = true;
  if (typeof ageGateKey === 'string' && ageGateKey.trim()) out.ageGateKey = ageGateKey;
  if (Array.isArray(canonicalRedirect)) {
    const params = canonicalRedirect.filter((p) => typeof p === 'string' && PARAM_RE.test(p));
    if (params.length > 0) out.canonicalRedirect = params;
  }
  if (Array.isArray(locales) && typeof defaultLocale === 'string' && defaultLocale.trim()) {
    const clean = locales.filter((l) => typeof l === 'string' && l.trim());
    if (clean.length > 0) {
      out.locales = clean;
      out.defaultLocale = defaultLocale;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Serialise `data` for `<script type="application/json" id="rf-site-data">`. Escapes `<`, `>`,
 * U+2028 and U+2029 so no value can close the script element or break HTML/JS boundaries, while
 * remaining standard JSON that `JSON.parse` decodes back to the exact original strings.
 */
export function serializeSiteData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length === 0) return '';
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
