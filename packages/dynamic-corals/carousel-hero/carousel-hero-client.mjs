import { carouselHeroParts } from './parts.mjs';

// The server leaves every slide in the scrolling row. Only a mounted hero stacks them.
function mount(root) {
  const parts = carouselHeroParts(root);
  if (!parts) return;
  const { track, prev, next, slides, leading } = parts;
  const start = Number(track.dataset.start);
  let current = Number.isInteger(start) && start >= 0 && start < slides.length ? start : 0;
  // A visitor may already be using the native row by the time the module loads.
  const focused = slides.findIndex(slide => slide.contains(document.activeElement));
  if (focused !== -1) current = focused;
  let paused = false;
  let timer;

  function show(index) {
    // On mount the row was fully visible. Fading then would flash every slide at once.
    if (index !== current) root.classList.add('st-car-fade');
    current = (index + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      slide.inert = i !== current;
      dots.children[i].setAttribute('aria-current', String(i === current));
    });
  }

  function pause() {
    paused = true;
    clearInterval(timer);
  }

  function select(index, control) {
    pause();
    // Clicks do not always focus buttons. Move focus before hiding its slide.
    if (index !== current && slides[current].contains(document.activeElement)) {
      control.focus({ preventScroll: true });
    }
    show(index);
  }

  const dots = document.createElement('div');
  dots.className = 'st-car-dots';
  slides.forEach((slide, i) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    // Use the page's translated content. innerText omits hidden Markdown delimiters.
    const name = slide.querySelector('h3')?.innerText.trim() || slide.querySelector('img')?.alt.trim();
    dot.setAttribute('aria-label', name || String(i + 1));
    dot.addEventListener('click', () => select(i, dot));
    dots.append(dot);
  });
  if (slides.length > 1) {
    track.parentElement.append(dots);
    prev.addEventListener('click', () => select(current - 1, prev));
    next.addEventListener('click', () => select(current + 1, next));
  }
  show(current);
  root.classList.add('st-car-hero');

  // Only float over an image at the very top of home. A section heading or lead
  // above the viewport needs the normal header space.
  if (leading && root.matches('body[data-page="home"][data-header="overlay"] .rf-main > :first-child')) {
    const header = document.querySelector('.rf-header');
    if (header) {
      header.classList.add('rf-header--overlay', 'rf-header--carousel');
      // Below the announcement band and the language banner while they are on screen, by the same rules as in
      // sitetile's header-overlay.js. Not a shared import: Astro would then load the header's script from two
      // files instead of inlining it in every page.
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
      // A shop's cart sticks to the top of the window, where the floating header is: it stops below it.
      const carts = document.querySelectorAll('[data-dynamic-coral="square-shop"]');
      const clearCarts = () => {
        const top = header.getBoundingClientRect().top;
        const floats = getComputedStyle(header).position === 'fixed' && top < window.innerHeight / 2;
        carts.forEach((el) => el.style.setProperty('--rf-float-end', floats ? `calc(${Math.max(0, top)}px + max(4.5rem, ${header.offsetHeight}px))` : ''));
      };
      const update = () => {
        if (band && !docked) header.style.setProperty('--rf-bars-end', Math.max(0, ...bars.map(reach)) + 'px');
        header.classList.toggle('is-solid', window.scrollY > 0);
        // Last: a theme can float the header, or give it another height, only once it is solid.
        if (carts.length) clearCarts();
      };
      const look = () => {
        header.style.removeProperty('--rf-bars-end');
        docked = header.getBoundingClientRect().top > window.innerHeight / 2;
        update();
      };
      window.addEventListener('scroll', update, { passive: true });
      if (!band) update();
      else {
        look();
        window.addEventListener('resize', look, { passive: true });
        if (window.ResizeObserver) {
          const sizes = new ResizeObserver(look);
          bars.forEach((bar) => sizes.observe(bar));
        }
      }
    }
  }

  const delay = Number(root.dataset.autoplay) * 1000;
  if (slides.length < 2 || !(delay > 0 && delay <= 2147483647)) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function sync() {
    clearInterval(timer);
    if (!paused && !motion.matches && !document.hidden && !root.matches(':focus-within')) {
      timer = setInterval(() => show(current + 1), delay);
    }
  }
  root.pause = pause;
  root.play = () => { paused = false; sync(); };
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') pause();
  });
  root.addEventListener('focusin', sync);
  root.addEventListener('focusout', () => queueMicrotask(sync));
  document.addEventListener('visibilitychange', sync);
  motion.addEventListener('change', sync);
  sync();
}

function init() {
  document.querySelectorAll('[data-dynamic-coral="carousel-hero"]').forEach(mount);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
