// Shared <head> data reader for site-runtime module entries (reef#4008 T2).
// Reads `<head>` through `Document.prototype`'s `head` getter — never `document.head` directly,
// because `Document` has overriding named properties (`<form name="head">`, `<img name="head">`,
// `<iframe name="head">` in `<body>` shadow `document.head` once the body is parsed) — and queries
// ONLY `head.querySelector('script#rf-site-data[type="application/json"]')`, never document-wide
// (`getElementById`/`document.querySelector`) and never attributes on `<html>`/`<body>`, so forged
// markup inside `<body>` cannot supply or override site data.

export const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function realHead(doc) {
  if (!doc || typeof Document === 'undefined' || !Document.prototype) return null;
  const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'head');
  if (!desc || typeof desc.get !== 'function') return null;
  try {
    return desc.get.call(doc);
  } catch (e) {
    return null;
  }
}

export function readSiteData(doc = typeof document !== 'undefined' ? document : null) {
  const head = realHead(doc);
  const el = head && head.querySelector('script#rf-site-data[type="application/json"]');
  if (!el) return null;
  try {
    const parsed = JSON.parse(el.textContent || '');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    return null;
  }
}
