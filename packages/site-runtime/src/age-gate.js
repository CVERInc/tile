/* site-runtime entry (reef#4008 T2-2). Age-gate confirmation persistence, reading `ageGateKey`
   from `<head>`'s `#rf-site-data` JSON block instead of an inline `define:vars` script. */
import { readSiteData, own } from './site-data.js';

const data = readSiteData();
const k = data && own(data, 'ageGateKey') && typeof data.ageGateKey === 'string' && data.ageGateKey
  ? data.ageGateKey
  : '';
if (k) {
  const ok = () => {
    try { sessionStorage.setItem(k, '1'); } catch (e) {}
    document.documentElement.setAttribute('data-age-confirmed', '');
  };
  const cb = document.getElementById('st-age-gate-check');
  if (cb && cb.checked) ok();
  const l = document.querySelector('[data-age-gate-confirm]');
  if (l) {
    l.addEventListener('click', ok);
    l.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const box = document.getElementById('st-age-gate-check');
        if (box) box.checked = true;
        ok();
      }
    });
  }
}
