/* site-runtime entry (reef#4008 T2-4). Language chooser ?return=/?has= link rewriter, reading
   `locales` and `defaultLocale` from `<head>`'s `#rf-site-data` JSON block instead of an inline
   script interpolating them. Keeps the same-origin URL check of reef#1910. */
import { readSiteData, own } from './site-data.js';

const data = readSiteData();
const LOCS = data && own(data, 'locales') && Array.isArray(data.locales)
  ? data.locales.filter((l) => typeof l === 'string' && l)
  : [];
const DEF = data && own(data, 'defaultLocale') && typeof data.defaultLocale === 'string' && data.defaultLocale
  ? data.defaultLocale
  : '';

if (LOCS.length && DEF) {
  const bare = (p) => {
    for (let i = 0; i < LOCS.length; i++) {
      const loc = LOCS[i];
      if (loc === DEF) continue;
      if (p === '/' + loc || p === '/' + loc + '/') return '/';
      if (p.indexOf('/' + loc + '/') === 0) return p.slice(('/' + loc).length);
    }
    return p;
  };
  const same = (h) => {
    try { return new URL(h, window.location.href).origin === window.location.origin; } catch (x) { return false; }
  };
  const l = () => {
    const n = new URLSearchParams(window.location.search);
    const e = n.get('return');
    if (!e || e.charAt(0) !== '/' || e.indexOf('//') === 0) return;
    const b = bare(e);
    const r = (n.get('has') || '').split(',').filter(Boolean);
    document.querySelectorAll('[data-language-link]').forEach((s) => {
      const t = s.getAttribute('data-locale');
      if (!t) return;
      const a = r.length && r.indexOf(t) < 0 ? '/' : b;
      let o = a;
      const h = s.getAttribute('data-no-home') !== null;
      if (h && (r.indexOf(t) < 0 || a === '/')) return;
      if (t !== DEF) o = a === '/' ? '/' + t + '/' : '/' + t + a;
      if (!same(o)) return;
      s.setAttribute('href', o);
      const li = h && s.parentNode;
      if (li) {
        li.removeAttribute('hidden');
        li.removeAttribute('style');
      }
    });
  };
  l();
  document.addEventListener('astro:page-load', l);
}
