/* site-runtime entry. A COPY of the script of packages/sitetile/astro/src/pages/preview/index.astro, kept identical to it by
   packages/site-runtime/build.test.mjs: change both or neither. The inline original is what pages
   carry today; this file is what a page loads instead once the layout's script-base mode exists. */
const KEY = 'pv-notice-ok';
const gate = document.getElementById('pv-gate');
const toc = document.getElementById('pv-toc');
let ok = false;
try { ok = sessionStorage.getItem(KEY) === '1'; } catch (e) {}
(ok ? toc : gate)?.removeAttribute('hidden');
document.getElementById('pv-gate-enter')?.addEventListener('click', () => {
  try { sessionStorage.setItem(KEY, '1'); } catch (e) {}
  gate?.setAttribute('hidden', '');
  toc?.removeAttribute('hidden');
});

// "Continue reading" — surfaces the last-read position saved by reader.js (ptr-pos:<book>)
const resumeLink = document.getElementById('pv-resume');
if (resumeLink) {
  try {
    const saved = JSON.parse(localStorage.getItem('ptr-pos:' + (resumeLink.dataset.book || 'book')) || 'null');
    if (saved && saved.chapter && saved.page) {
      resumeLink.setAttribute('href', '/preview/' + saved.chapter + '#' + saved.page);
      resumeLink.removeAttribute('hidden');
    }
  } catch (e) {}
}
