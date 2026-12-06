// Shared <head> data reader for site-runtime module entries (reef#4008 T2).
// Queries ONLY `document.head.querySelector('script#rf-site-data[type="application/json"]')` —
// never document-wide (`getElementById`/`document.querySelector`) and never attributes on
// `<html>`/`<body>`, so forged markup inside `<body>` cannot supply or override site data.

export const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

export function readSiteData(doc = typeof document !== 'undefined' ? document : null) {
  const el = doc && doc.head && doc.head.querySelector('script#rf-site-data[type="application/json"]');
  if (!el) return null;
  try {
    const parsed = JSON.parse(el.textContent || '');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (e) {
    return null;
  }
}
