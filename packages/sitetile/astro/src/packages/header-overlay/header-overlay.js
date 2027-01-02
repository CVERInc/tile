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

  // The announcement band is in the page's flow above the hero and may wrap to several lines; the language
  // banner, a bar of the kind that pushes the page down, comes after it. While they are on screen the header
  // starts at their lower edge (site.css reads the property; a theme's own `top` wins). The coral
  // carousel-hero does the same for its header. Every page carries this script, so it finds them
  // without their own names: a page that has neither holds no trace of them. The band stands before the
  // header; a note after it is the site's own embed.
  const band = document.querySelector('body > div[role="note"] ~ .rf-header') && document.querySelector('body > div[role="note"]');
  const bars = band ? [band, ...document.querySelectorAll('body > .bleedblend-top.bleedblend-push')] : [];
  // How far down the window a bar reaches that is at the top of the page or stuck to the top of the window;
  // 0 for one that is hidden or that a theme has put lower.
  const reach = (bar) => {
    const r = bar.getBoundingClientRect();
    const stuck = /fixed|sticky/.test(getComputedStyle(bar).position);
    return r.top + (stuck ? 0 : window.scrollY) < window.innerHeight / 2 ? r.bottom : 0;
  };
  // A theme can dock the header at the bottom of the window. A `top` would stretch it, so it gets none.
  let docked = false;
  const look = () => {
    if (!band) return;
    header.style.removeProperty('--rf-bars-end');
    docked = header.getBoundingClientRect().top > window.innerHeight / 2;
  };
  // Returns how far down the header starts because of them: 0 without a band, or where the theme places it.
  const belowBand = () => {
    if (!band || docked) return 0;
    const end = Math.max(0, ...bars.map(reach));
    header.style.setProperty('--rf-bars-end', end + 'px');
    return Math.abs(header.getBoundingClientRect().top - end) < 1 ? end : 0;
  };

  // The sidebar and a shop's cart stick to the top of the window, where the floating header is: they stop below
  // it. site.css and the shop's own stylesheet read the property. A sticky or docked header leaves them alone.
  const sticky = document.querySelectorAll('.st-sidebar, [data-dynamic-coral="square-shop"]');
  const clearSticky = () => {
    if (!sticky.length) return;
    const top = header.getBoundingClientRect().top;
    const floats = getComputedStyle(header).position === 'fixed' && top < window.innerHeight / 2;
    sticky.forEach((el) => el.style.setProperty('--rf-float-end', floats ? `calc(${Math.max(0, top)}px + max(4.5rem, ${header.offsetHeight}px))` : ''));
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
    // Last: a theme can float the header, or give it another height, only once it is solid.
    clearSticky();
  };
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(apply);
  };
  const onResize = () => { look(); apply(); };
  onResize();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });
  if (band && window.ResizeObserver) {
    const sizes = new ResizeObserver(onResize);
    bars.forEach((bar) => sizes.observe(bar));
  }
})();
