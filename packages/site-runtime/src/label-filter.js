/* site-runtime entry. A COPY of the two inline scripts of packages/sitetile/astro/src/pages/search/label/[tag]/index.astro
   (and of …/page/[n].astro, which carries the same two), kept identical to it by
   packages/site-runtime/build.test.mjs: change both or neither. The inline original is what pages
   carry when SCRIPT_BASE is unset; this file is what a page loads instead when it is set. */
// Progressive-enhancement tag filter (same as /devlog): pills hidden until JS runs,
// then clicking a pill narrows the on-page entries by tag.
(() => {
  const root = document.querySelector('[data-tag-filter]');
  if (!root) return;
  root.hidden = false;
  const pills = [...root.querySelectorAll('.bl-filter-pill')];
  const entries = [...document.querySelectorAll('.bl-entry')];
  const apply = (tag) => {
    for (const li of entries) {
      const ts = (li.dataset.tags || '').split('|').filter(Boolean);
      li.style.display = tag === '*' || ts.includes(tag) ? '' : 'none';
    }
    for (const pill of pills) pill.classList.toggle('is-active', pill.dataset.tag === tag);
  };
  for (const pill of pills) pill.addEventListener('click', () => {
    apply(pill.classList.contains('is-active') && pill.dataset.tag !== '*' ? '*' : pill.dataset.tag);
  });
})();

// 🩸 added 2026-07-13: month-archive filter — same `?ym=YYYY-MM` mechanism as
// /devlog (BlogIndexView.astro): narrows this label's already-filtered `.bl-entry` list
// further by month, via the matching `data-ym` attribute. Independent IIFE (unlike the
// tag-pill filter above, which no-ops with no tags on this label) so it still works on a
// tagless label. See BlogIndexView.astro for the full note.
(() => {
  const params = new URLSearchParams(location.search);
  const ym = params.get('ym');
  if (!ym) return;
  const pills = [...document.querySelectorAll('.bl-filter-pill')];
  // By tag identity (tags that differ only in case are one tag, shown under one spelling): an old
  // `?tag=macos` link resolves to the `macOS` pill and keeps its tag constraint.
  const key = (t) => String(t).normalize('NFC').toLowerCase();
  const asked = params.get('tag');
  const pill = asked ? pills.find((p) => key(p.dataset.tag || '') === key(asked)) : null;
  const wantedTag = pill ? pill.dataset.tag : null;
  const tagOk = !!wantedTag;
  for (const li of document.querySelectorAll('.bl-entry')) {
    const matchesYm = (li.dataset.ym || '') === ym;
    const matchesTag = !tagOk || (li.dataset.tags || '').split('|').filter(Boolean).includes(wantedTag);
    li.style.display = (matchesYm && matchesTag) ? '' : 'none';
  }
  if (tagOk) for (const pill of pills) pill.classList.toggle('is-active', pill.dataset.tag === wantedTag);
})();
