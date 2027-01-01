// Transparent header over a full-bleed immersive hero (juiart pattern): the header overlays the
// hero with no background, then fades in its solid background once the hero is scrolled past.
// OPT-IN + self-gating: only activates when the page leads with a full-bleed immersive hero — the
// entrance hero (`.st-hero[data-enter]`) OR the layered parallax hero (`.st-hero-layered`). On every
// other page/site it no-ops, so the normal solid header stands.
(function () {
  const header = document.querySelector('.rf-header');
  const hero = document.querySelector('.st-hero[data-enter], .st-hero-layered');
  if (!header || !hero) return;

  header.classList.add('rf-header--overlay');

  // The hero's own CONTENT block (logo / heading / lead) — the thing whose ink can collide with
  // the header's. Layered hero wraps it in .st-hero-overlay; the flat entrance hero's h1 stands in.
  // reef#2857: a text-free hero writes no h1 — its first element that is not the `.st-hero-bg`
  // picture layer stands in (its lead / CTA), and a hero with nothing but the picture collides with
  // nothing. (Falling back to the hero itself put the "content" at the page top: solid from frame one.)
  const content = hero.querySelector('.st-hero-overlay') || hero.querySelector('h1')
    || Array.from(hero.children).find((c) => !c.classList.contains('st-hero-bg')) || null;

  // The announcement band is in the page's flow above the hero and may wrap to several lines. While it is
  // on screen the header starts at its lower edge (site.css reads the property; a theme's own `top` wins).
  // Returns how far down the header starts because of the band: 0 without one, or where the theme places it.
  const band = document.querySelector('.rf-announce');
  const belowBand = () => {
    if (!band) return 0;
    const end = Math.max(0, band.getBoundingClientRect().bottom);
    header.style.setProperty('--rf-announce-end', end + 'px');
    return Math.abs(header.getBoundingClientRect().top - end) < 1 ? end : 0;
  };

  let ticking = false;
  const apply = () => {
    ticking = false;
    const headerEnd = belowBand() + header.offsetHeight;
    // Solid once the hero is (nearly) scrolled past — OR the moment the hero's own content block
    // reaches the header band. The old past-the-hero-only trigger left the header transparent for
    // the ENTIRE scroll through the hero, so the cover's big white logo slid under white nav links
    // mid-scroll: looks exactly like a z-index failure, measures as correct stacking (z=20, nav on
    // top) — it's ink-on-ink, not paint order. Same on short viewports at rest, where the
    // bottom-anchored logo already starts inside the header band. 2026-07-17, reported by the
    // maintainer from a wide-short window.
    const past = window.scrollY > Math.max(0, hero.offsetHeight - header.offsetHeight - 8);
    const colliding = !!content && content.getBoundingClientRect().top < headerEnd + 8;
    header.classList.toggle('is-solid', past || colliding);
  };
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(apply);
  };
  apply();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', apply, { passive: true });
  if (band && window.ResizeObserver) new ResizeObserver(apply).observe(band);
})();
