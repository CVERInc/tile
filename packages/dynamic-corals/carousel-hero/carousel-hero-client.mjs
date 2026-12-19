// The server leaves every slide in the scrolling row. Only a mounted hero stacks them.
function mount(root) {
  const track = root.querySelector('.st-car-track');
  const prev = root.querySelector('.st-car-prev');
  const next = root.querySelector('.st-car-next');
  if (!track || !prev || !next || root.classList.contains('st-car-hero')) return;
  const slides = Array.from(track.children);
  if (!slides.length) return;
  const start = Number(track.dataset.start);
  let current = Number.isInteger(start) && start >= 0 && start < slides.length ? start : 0;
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

  function select(index) {
    pause();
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
    dot.addEventListener('click', () => select(i));
    dots.append(dot);
  });
  if (slides.length > 1) {
    track.parentElement.append(dots);
    prev.addEventListener('click', () => select(current - 1));
    next.addEventListener('click', () => select(current + 1));
  }
  show(current);
  root.classList.add('st-car-hero');

  // Only float over an image at the very top of home. A section heading or lead
  // above the viewport needs the normal header space.
  if (root.matches('body[data-page="home"][data-header="overlay"] .rf-main > :first-child') &&
      root.firstElementChild === track.parentElement) {
    const header = document.querySelector('.rf-header');
    if (header) {
      header.classList.add('rf-header--overlay', 'rf-header--carousel');
      const update = () => header.classList.toggle('is-solid', window.scrollY > 0);
      window.addEventListener('scroll', update, { passive: true });
      update();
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
