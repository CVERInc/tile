// REEF with Pagetile — the reader controller (client-side, progressive enhancement).
// One chapter's page images live in the DOM (rendered by /preview/[chapter].astro); this
// module switches paged⇄scroll, drives page-turns, the thumbnail scrubber, resume, immersive
// mode, and the progress readout. No framework — same posture as theme-toggle/locale-banner.
// Without JS the page still shows all pages in a readable vertical stack (the <noscript> path).
//
// Mirrors the Amazon Manga (Kindle web) reader the maintainer studied 2026-07-07:
//   • paged (single / wide-screen 2-up spread) ⇄ vertical continuous scroll toggle
//   • ltr / rtl reading direction (book frontmatter)
//   • bottom thumbnail scrubber, chapter progress "page N / chapter-total · X%"
//   • resume last-read position, immersive (chrome-hiding) mode
//   • a page turn that turns: tapped, keyed and button turns play as a leaf turning on the spine
//   • a photobook's pages composed at view time: the kind the author left out is decided by the
//     photo's own shape, through the same book-core rule the model documents
import { defaultKind } from '../../../../../pagetile/book-core.js';
const root = document.querySelector('.ptr');
// A chapter holding a flow page (reef#2279) is read by flow-view.js, reached ONLY through import(),
// so a comic, PDF or photobook chapter never loads it and runs initReader exactly as before. If the
// flow view cannot start (the engine failed to load), the fixed reader still makes the chapter readable.
if (root && root.querySelector('.ptr-page[data-kind="flow"]')) {
  import('./flow-view.js').then((m) => m.mountFlowReader(root)).then((r) => { if (!r) initReader(root); }, () => initReader(root));
} else if (root) initReader(root);

function initReader(root) {
  const track = root.querySelector('.ptr-track');
  const pages = Array.from(root.querySelectorAll('.ptr-page'));
  const endcap = root.querySelector('.ptr-endcap');   // trailing "next chapter" panel (optional)
  const book = root.dataset.book || 'book';
  const chapterId = root.dataset.chapter || '';
  const direction = root.dataset.direction === 'rtl' ? 'rtl' : 'ltr';
  const rtl = direction === 'rtl';
  const prevChapterUrl = root.dataset.prevChapter || '';   // '' at the first chapter
  const END_HASH = '__end';   // sentinel: open the target chapter on its LAST page (Prev-into-chapter)

  const K = {
    mode: 'ptr-mode:' + book,
    spread: 'ptr-spread:' + book,
    pos: 'ptr-pos:' + book,
    turn: 'ptr-turn:' + book,
  };
  const get = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };

  // ── photobook composition ──────────────────────────────────────────────────
  // A comic page IS its image; a photobook page is composed from photo + kind + focus. The server
  // rendered what the author declared; a page without a kind gets one here, from the photo itself,
  // the moment its pixels are known — `defaultKind` is book-core's, so the rule lives in one place.
  // A photo that fails to load is put on a mat: nothing to crop, and the page must not stay hidden.
  const photobook = root.dataset.source === 'photobook';
  if (photobook) {
    root.dataset.compose = 'on';
    pages.forEach((fig) => {
      if (fig.dataset.kind) return;
      const im = fig.querySelector('img');
      if (!im) { fig.dataset.kind = 'mat'; return; }
      const decide = () => { if (!fig.dataset.kind) fig.dataset.kind = defaultKind(im.naturalWidth, im.naturalHeight) || 'mat'; };
      if (im.complete) decide();   // loaded (or already broken: no size → mat) before this ran
      else {
        im.addEventListener('load', decide, { once: true });
        im.addEventListener('error', () => { if (!fig.dataset.kind) fig.dataset.kind = 'mat'; }, { once: true });
      }
    });
  }

  let mode = get(K.mode, root.dataset.mode || 'paged');   // 'paged' | 'scroll'
  let spread = get(K.spread, 'auto');                     // 'on' | 'off' | 'auto'
  let cur = 0;                                            // current page index within chapter

  // ── mode + spread application ──────────────────────────────────────────────
  const wideEnough = () => window.innerWidth >= 900;
  const spreadOn = () => mode === 'paged' && (spread === 'on' || (spread === 'auto' && wideEnough()));
  function applyLayout() {
    root.dataset.mode = mode;
    root.dataset.spread = spreadOn() ? 'on' : 'off';
    const mb = root.querySelector('[data-act="mode"]');
    if (mb) mb.setAttribute('aria-pressed', mode === 'scroll' ? 'true' : 'false');
    // keep the current page in view across a layout change
    requestAnimationFrame(() => goToIndex(cur, 'auto'));
  }

  // ── navigation ─────────────────────────────────────────────────────────────
  // Spread pairing models a real book: page 0 is a LONE cover, then pages pair up
  // (1,2)(3,4)… — so `pairLeft(i)` is the left (binding-start) page of i's pair.
  const pairLeft = (i) => (i <= 0 ? 0 : i - ((i + 1) % 2));   // 1→1,2→1,3→3,4→3
  // Programmatic moves are AUTHORITATIVE: they set `cur` and suppress the observer for a
  // beat so the reflow/scroll they trigger can't clobber the position (the bug that reset
  // resume to page 1 on every mode toggle). Free user-scrolling still updates via the observer.
  let suppress = false, suppressT = null;
  let atEndcap = false;   // showing the trailing next-chapter panel (past the last page)
  let waiting = null;     // { target, forward }: a turn held for its pictures (step), at most TURN_WAIT_MS
  function suppressBriefly(ms) { suppress = true; clearTimeout(suppressT); suppressT = setTimeout(() => { suppress = false; }, ms || 700); }
  function goToIndex(i, behavior) {
    i = Math.max(0, Math.min(pages.length - 1, i));
    const el = pages[i];
    if (!el) return;
    landTurn();          // direct jumps and layout changes must not retain an old leaf over the destination
    waiting = null;       // a move made now outranks a turn still waiting for its pictures
    cur = i;
    atEndcap = false;     // moved back onto a real page
    suppressBriefly();
    onPageChange();
    if (mode === 'scroll') {
      el.scrollIntoView({ behavior: behavior || 'smooth', block: 'start' });
    } else if (spreadOn() && i > 0) {
      // spread: align the LEFT page of the pair to the reading edge → clean two-up, no slivers.
      // (`inline:start` is direction-aware, so under CSS direction:rtl it aligns to the right.)
      pages[pairLeft(i)].scrollIntoView({ behavior: behavior || 'smooth', inline: 'start', block: 'nearest' });
    } else {
      // lone cover (spread) or single paged: center it. inline:center is direction-aware.
      el.scrollIntoView({ behavior: behavior || 'smooth', inline: 'center', block: 'nearest' });
    }
  }
  // advance = move forward in READING order (spread steps a whole pair; lone cover steps 1).
  // Book boundaries: at the FIRST page, Prev crosses into the previous chapter's LAST page
  // (disabled at the very first chapter); at the LAST page, Next reveals the next-chapter endcap
  // then crosses into it (disabled at the very last chapter, where no endcap exists).
  function step(forward) {
    landWaiting();        // a second turn while the first waits: the first lands now, this one starts there
    if (forward && atEndcap) { goToNextChapter(); return; }
    if (!forward && atEndcap) { goToIndex(cur, 'smooth'); return; }
    if (forward && cur >= pages.length - 1) {
      if (endcap) revealEndcap();                     // next chapter exists → transition panel
      return;                                         // last chapter → no-op (Next is disabled)
    }
    if (!forward && cur === 0) {
      if (prevChapterUrl) location.href = prevChapterUrl + '#' + END_HASH;   // → prev chapter, last page
      return;                                         // first chapter → no-op (Prev is disabled)
    }
    let target;
    if (spreadOn()) {
      if (forward) target = cur === 0 ? 1 : pairLeft(cur) + 2;
      else { const pl = pairLeft(cur); target = pl <= 1 ? 0 : pl - 2; }
    } else {
      target = cur + (forward ? 1 : -1);
    }
    if (turnLeaf(target, forward)) return;
    // Only the pictures were missing: give them a short, bounded moment, then turn — or slide if a
    // picture is genuinely slow. The reader's position does not move until one or the other happens.
    const late = flipPossible() ? unreadyFor(target) : [];
    if (!late.length) { goToIndex(target, 'smooth'); return; }
    const w = waiting = { target, forward };
    const ready = Promise.all(late.map((im) => { readyImg(im); return im.decode ? im.decode().catch(() => {}) : null; }));
    Promise.race([ready, new Promise((r) => setTimeout(r, TURN_WAIT_MS))]).then(() => {
      if (waiting !== w) return;   // something else moved the reader meanwhile
      waiting = null;
      if (!turnLeaf(target, forward)) goToIndex(target, 'smooth');
    });
  }
  // A turn waiting for its pictures, landed at once (no animation) on its destination.
  function landWaiting() {
    if (!waiting) return;
    const t = waiting.target;
    waiting = null;
    goToIndex(t, 'instant');
  }

  // ── pictures ready before a turn needs them ──────────────────────────────────
  // A turn draws its leaf from decoded pictures: both pages it leaves and, in a spread, both it lands
  // on. Off-screen pages in the horizontal track are <img loading="lazy">, and a lazy picture beside
  // the viewport had usually not loaded when the reader turned to it — so every forward spread turn
  // fell back to the slide. Whenever the reader arrives somewhere, the neighbouring spread (or page)
  // on each side is asked for now and decoded, so the next turn in either direction finds it ready.
  const readied = new Set();
  function readyImg(im) { if (im && im.loading === 'lazy') im.loading = 'eager'; }
  function readyPage(i) {
    if (i < 0 || i >= pages.length || readied.has(i)) return;
    readied.add(i);
    const im = pages[i].querySelector('img');
    if (!im) return;
    readyImg(im);
    if (typeof im.decode === 'function') im.decode().catch(() => {});   // a broken picture: the turn slides
  }
  function readyAround(i) {
    if (mode !== 'paged') return;
    if (spreadOn()) { const pl = pairLeft(i); for (let k = pl - 2; k <= pl + 3; k++) readyPage(k); }
    else for (let k = i - 1; k <= i + 1; k++) readyPage(k);
  }

  // ── the page turn ──────────────────────────────────────────────────────────
  // A turn the reader ASKED for (edge tap, arrow key, the Prev/Next buttons) plays as a leaf
  // turning on the spine: the page on the turning side swings over in 3D, and in a spread its back
  // is the next pair's facing page — the one it lands on, as in a real book. It is drawn over the
  // stage while the track underneath has already jumped to the destination, so the reader's own
  // state (cur, progress, resume, the observer) moves exactly as it did before and nothing about
  // paging depends on the animation having run.
  //
  // A SWIPE is not this. A finger dragging the track is the native scroll-snap slide, which follows
  // the finger and never makes someone who is flicking through twenty pages wait for a show.
  //
  // Ours, not a library: the corner-peel kind (a curl that tracks the finger) is ~125 KB of geometry
  // in the one maintained-looking open-source option, last released 2022. A hinge turn is a
  // rotateY, two faces and two shades; owning it costs less than depending on it.
  //
  // It stands down — and the old slide plays — whenever the turn has no honest shape: scroll mode,
  // the reader's own "slide" choice, the system's Reduce Motion, a cover or a lone last page in a
  // spread (no facing pair to turn), crossing a chapter, or a picture still missing after a short wait
  // (TURN_WAIT_MS; the neighbouring pictures are readied ahead, so that wait is rarely needed).
  const TURN_MS = 620;
  let turnStyle = get(K.turn, root.dataset.turn === 'slide' ? 'slide' : 'flip');   // 'flip' | 'slide'
  const reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const stage = root.querySelector('.ptr-stage');
  let turning = null;   // { anims, layer } while a leaf is in the air

  // Land the leaf in flight at once. A second tap mid-turn means "and the next one" — it must not
  // wait, and it must not start from a page the reader has already left.
  function landTurn() {
    if (!turning) return;
    turning.anims.forEach((a) => { try { a.cancel(); } catch (e) {} });
    turning.layer.remove();
    turning = null;
  }
  const loadedImg = (i) => {
    const im = pages[i] && pages[i].querySelector('img');
    return im && im.complete && im.naturalWidth > 0 ? im : null;
  };
  // The drawn box of an <img> with object-fit: contain — the picture, not the letterboxed element —
  // in stage coordinates, so the leaf hinges on the page's real edge rather than the stage's.
  function pictureBox(im, stageRect) {
    const r = im.getBoundingClientRect();
    const k = Math.min(r.width / im.naturalWidth, r.height / im.naturalHeight);
    const w = im.naturalWidth * k, h = im.naturalHeight * k;
    return { left: r.left - stageRect.left + (r.width - w) / 2, top: r.top - stageRect.top + (r.height - h) / 2, width: w, height: h };
  }
  // What a turn lifts: on a comic the picture; on a photobook the whole composed page — a full page
  // IS its box (the photo is cropped to it), and a mat page is the paper, margin included.
  function sheetBox(im, stageRect) {
    if (!photobook) return pictureBox(im, stageRect);
    const r = im.closest('.ptr-page').getBoundingClientRect();
    return { left: r.left - stageRect.left, top: r.top - stageRect.top, width: r.width, height: r.height };
  }
  // The two visible pages of a spread, sorted by where they are DRAWN (direction: rtl swaps them).
  function facing(i) {
    const pl = pairLeft(i);
    if (pl < 1 || pl + 1 >= pages.length) return null;   // the lone cover, or an odd last page
    const a = loadedImg(pl), b = loadedImg(pl + 1);
    if (!a || !b) return null;
    return a.getBoundingClientRect().left <= b.getBoundingClientRect().left ? { left: a, right: b } : { left: b, right: a };
  }
  function face(cls, im) {
    const f = document.createElement('div');
    f.className = 'ptr-leaf-face ' + cls;
    if (im) { const c = new Image(); c.src = im.currentSrc || im.src; c.alt = ''; f.append(c); }
    const fig = photobook && im && im.closest('.ptr-page');
    if (fig) {
      // the face is drawn the way its page is: same kind, same focus
      if (fig.dataset.kind) f.dataset.kind = fig.dataset.kind;
      const focus = fig.style.getPropertyValue('--ptr-focus');
      if (focus) f.style.setProperty('--ptr-focus', focus);
      // A mat photo keeps the box it lies in on its paper. Refitted to the face, a photo smaller than
      // the mat would grow for the length of the turn. A face is its page's size (sheetBox; the back
      // face is the next pair's page, which in a spread is the same size), so the photo's offset on
      // its page is its offset on the face.
      if (f.dataset.kind === 'mat') {
        const pr = fig.getBoundingClientRect(), ir = im.getBoundingClientRect();
        place(f.firstChild, { left: ir.left - pr.left, top: ir.top - pr.top, width: ir.width, height: ir.height });
      }
    }
    const shade = document.createElement('div');
    shade.className = 'ptr-leaf-shade';
    f.append(shade);
    return f;
  }
  function place(el, b) {
    el.style.left = b.left + 'px'; el.style.top = b.top + 'px';
    el.style.width = b.width + 'px'; el.style.height = b.height + 'px';
  }

  // Everything a turn needs except its pictures.
  function flipPossible() {
    if (mode !== 'paged' || turnStyle !== 'flip' || !stage) return false;
    if (reduceMotion && reduceMotion.matches) return false;
    return typeof Element.prototype.animate === 'function';
  }
  // The pictures a turn to `target` would draw that are still on their way. Empty when the turn has
  // no shape whatever the pictures do (the lone cover, an odd last page), and for a picture that has
  // finished without pixels (broken): waiting cannot help either, so those slide at once.
  const TURN_WAIT_MS = 350;
  function unreadyFor(target) {
    if (target < 0 || target >= pages.length || target === cur) return [];
    let idx;
    if (spreadOn()) {
      const a = pairLeft(cur), b = pairLeft(target);
      if (a < 1 || a + 1 >= pages.length || b < 1 || b + 1 >= pages.length) return [];
      idx = [a, a + 1, b, b + 1];
    } else idx = [cur, target];
    return idx.map((i) => pages[i].querySelector('img')).filter((im) => im && !im.complete);
  }

  function turnLeaf(target, forward) {
    landTurn();
    if (!flipPossible()) return false;
    if (target < 0 || target >= pages.length || target === cur) return false;
    const towardRight = forward !== rtl;   // the turning page sits on this side of the spine
    const sr = stage.getBoundingClientRect();
    let leafImg, stayImg = null, backImg = null;
    if (spreadOn()) {
      const now = facing(cur), next = facing(target);
      if (!now || !next) return false;
      leafImg = towardRight ? now.right : now.left;     // the page that turns over…
      stayImg = towardRight ? now.left : now.right;     // …the one it lands on, until it lands…
      backImg = towardRight ? next.left : next.right;   // …and what is printed on its back
    } else {
      leafImg = loadedImg(cur);
      if (!leafImg || !loadedImg(target)) return false;
    }
    const leafBox = sheetBox(leafImg, sr);

    const layer = document.createElement('div');
    layer.className = 'ptr-turn';
    if (stayImg) {
      const stay = face('ptr-leaf-stay', stayImg);
      place(stay, sheetBox(stayImg, sr));
      layer.append(stay);
    }
    const leaf = document.createElement('div');
    leaf.className = 'ptr-leaf ' + (towardRight ? 'ptr-hinge-left' : 'ptr-hinge-right');
    place(leaf, leafBox);
    leaf.style.transformOrigin = towardRight ? 'left center' : 'right center';   // the spine
    const front = face('ptr-leaf-front', leafImg);
    const back = face('ptr-leaf-back' + (backImg ? '' : ' ptr-leaf-paper'), backImg);
    leaf.append(front, back);
    layer.append(leaf);
    stage.append(layer);

    // The layer now covers what the reader is looking at, so the track can jump under it in the
    // same frame: nothing flashes, and from here on the reader's state is the destination's.
    goToIndex(target, 'instant');

    const end = towardRight ? -180 : 180;
    const timing = { duration: TURN_MS, easing: 'cubic-bezier(.3,.05,.25,1)', fill: 'both' };
    const anims = [
      // perspective() INSIDE the transform, not `perspective` on the layer: WebKit (Safari, every
      // iOS browser) drew the parent-perspective version flat — a page squashing sideways instead of
      // turning. Measured in Playwright WebKit 26.5 on 2026-10-20; Chromium drew both the same.
      leaf.animate([{ transform: 'perspective(2400px) rotateY(0deg)' }, { transform: 'perspective(2400px) rotateY(' + end + 'deg)' }], timing),
      // Share the rotation's eased progress: offset .5 is 90 degrees, which this curve reaches
      // before half the elapsed time. Delaying the back shade by TURN_MS / 2 left it unshaded
      // for 110 ms after the face flipped, then snapped its opacity from 0 to .45.
      front.querySelector('.ptr-leaf-shade').animate([{ opacity: 0 }, { opacity: 0.45, offset: 0.5 }, { opacity: 0.45 }], timing),
      back.querySelector('.ptr-leaf-shade').animate([{ opacity: 0.45 }, { opacity: 0.45, offset: 0.5 }, { opacity: 0 }], timing),
    ];
    turning = { anims, layer };
    anims[0].finished.then(() => { if (turning && turning.layer === layer) landTurn(); }, () => {});
    return true;
  }
  // A finger on the track takes over: whatever is mid-air (or waiting to be) lands now.
  track.addEventListener('pointerdown', () => { landWaiting(); landTurn(); }, { passive: true });
  if (reduceMotion && reduceMotion.addEventListener) reduceMotion.addEventListener('change', landTurn);
  function applyTurnStyle() {
    root.dataset.turn = turnStyle;
    const b = root.querySelector('[data-act="turn"]');
    if (b) b.setAttribute('aria-pressed', turnStyle === 'flip' ? 'true' : 'false');
  }
  applyTurnStyle();
  // follow the endcap's own link (the whole panel is the <a> to the next chapter)
  function goToNextChapter() {
    if (!endcap) return;
    const link = endcap.matches('a') ? endcap : endcap.querySelector('a');
    if (link && link.href) location.href = link.href;
  }
  // grey out Prev/Next at the book's two absolute ends (start of ch.1, end of last ch.)
  function updateNavButtons() {
    const prevBtn = root.querySelector('[data-act="prev"]');
    const nextBtn = root.querySelector('[data-act="next"]');
    const atBookStart = !atEndcap && cur === 0 && !prevChapterUrl;
    const atBookEnd = !atEndcap && cur >= pages.length - 1 && !endcap;
    if (prevBtn) prevBtn.disabled = atBookStart;
    if (nextBtn) nextBtn.disabled = atBookEnd;
  }

  // ── current-page tracking (drives progress, scrubber, resume) ──────────────
  // Detect the page crossing the viewport CENTER via a thin center-band rootMargin — robust for
  // manga pages taller than the viewport (which never reach a high intersectionRatio) and for
  // both the vertical (scroll) and horizontal (paged) axes.
  let io = null;
  function makeObserver() {
    if (io) io.disconnect();
    const band = mode === 'scroll' ? '-45% 0px -45% 0px' : '0px -45% 0px -45%';
    io = new IntersectionObserver((entries) => {
      if (suppress) return;
      const hit = entries.find((e) => e.isIntersecting);
      if (!hit) return;
      const i = pages.indexOf(hit.target);
      if (i < 0 || i === cur) return;
      cur = i;
      onPageChange();
    }, { root: mode === 'scroll' ? null : track, rootMargin: band, threshold: 0 });
    pages.forEach((p) => io.observe(p));
  }
  makeObserver();

  function onPageChange() {
    // progress is CHAPTER-scoped (matches the scrubber, which only holds this chapter's pages,
    // and the one-route-per-chapter model) — not book-wide. `pages` is this chapter's pages.
    const chapTotal = pages.length;
    const pct = chapTotal > 1 ? Math.round(cur / (chapTotal - 1) * 100) : 100;
    readyAround(cur);
    const prog = root.querySelector('.ptr-progress');
    if (prog) prog.textContent = (cur + 1) + ' / ' + chapTotal + ' · ' + pct + '%';
    updateNavButtons();
    // scrubber highlight + keep active thumb in view. Centre the thumb by scrolling ONLY the
    // horizontal scrubber container — NOT via scrollIntoView, whose block:nearest would drag the
    // whole (very tall, in scroll mode) document down to the footer-anchored scrubber. That was
    // the "can't scroll after switching to scroll view" bug: every observer tick yanked us to the
    // bottom. Scoping the move to .ptr-scrub.scrollTo keeps the document scroll untouched.
    const thumbs = root.querySelectorAll('.ptr-thumb');
    thumbs.forEach((t, ti) => t.setAttribute('aria-current', ti === cur ? 'true' : 'false'));
    const activeThumb = thumbs[cur];
    if (activeThumb) {
      const scrub = activeThumb.parentElement;
      if (scrub) scrub.scrollTo({ left: activeThumb.offsetLeft - (scrub.clientWidth - activeThumb.clientWidth) / 2, behavior: 'smooth' });
    }
    // resume: remember chapter + page id
    const pid = pages[cur] && pages[cur].dataset.page;
    if (pid) set(K.pos, JSON.stringify({ chapter: chapterId, page: pid }));
    // reflect page in the URL hash without a history entry (deep-linkable)
    if (pid && ('replaceState' in history)) history.replaceState(null, '', '#' + pid);
  }

  // ── controls wiring ────────────────────────────────────────────────────────
  root.querySelector('[data-act="next"]')?.addEventListener('click', () => step(true));
  root.querySelector('[data-act="prev"]')?.addEventListener('click', () => step(false));
  // tap zones: edge = page turn (CSS positions fwd/back per direction), center = toggle chrome
  root.querySelector('.ptr-tap-fwd')?.addEventListener('click', () => step(true));
  root.querySelector('.ptr-tap-back')?.addEventListener('click', () => step(false));
  root.querySelector('.ptr-tap-center')?.addEventListener('click', () => toggleImmersive());
  // The tap zones are buttons for the keyboard and assistive tech, but they take no pointer (CSS):
  // laid over the track, they caught every finger that touched the page, so a swipe never reached
  // the scroller. A pointer tap lands on the track instead and is resolved here to the zone whose box
  // it fell in — the boxes are still laid out, and still placed per direction by the CSS. A drag is
  // not a tap; a link or button inside the track (the next-chapter panel) keeps its own click.
  const taps = Array.from(root.querySelectorAll('.ptr-tap'));
  const tapAt = (x, y) => taps.find((b) => {
    const r = b.getBoundingClientRect();
    return r.width > 0 && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  });
  let downAt = null;
  track.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; }, { passive: true });
  track.addEventListener('click', (e) => {
    if (mode !== 'paged' || e.defaultPrevented) return;
    if (e.target instanceof Element && e.target.closest('a, button, input, select, textarea, label')) return;
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 10) return;
    tapAt(e.clientX, e.clientY)?.click();
  });
  // a mouse still sees which way a click will turn: the zone's own cursor
  track.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const b = mode === 'paged' ? tapAt(e.clientX, e.clientY) : null;
    track.style.cursor = b ? getComputedStyle(b).cursor : '';
  }, { passive: true });

  root.querySelector('[data-act="mode"]')?.addEventListener('click', () => {
    landWaiting(); landTurn();
    mode = mode === 'scroll' ? 'paged' : 'scroll';
    set(K.mode, mode);
    suppressBriefly(900);       // hold position across the reflow the mode switch triggers
    makeObserver();             // observer root + axis differ per mode → rebuild
    applyLayout();              // re-asserts `cur` into view via goToIndex
  });
  root.querySelector('[data-act="spread"]')?.addEventListener('click', () => {
    spread = spreadOn() ? 'off' : 'on';
    set(K.spread, spread);
    applyLayout();
  });
  root.querySelector('[data-act="turn"]')?.addEventListener('click', () => {
    turnStyle = turnStyle === 'flip' ? 'slide' : 'flip';
    set(K.turn, turnStyle);
    landWaiting(); landTurn();
    applyTurnStyle();
  });
  root.querySelector('[data-act="immersive"]')?.addEventListener('click', toggleImmersive);
  // immersive close button (top-left, only shown in immersive) — exits full screen
  root.querySelector('[data-act="close"]')?.addEventListener('click', () => {
    if (document.body.classList.contains('ptr-immersive')) toggleImmersive();
  });
  function toggleImmersive() {
    const on = document.body.classList.toggle('ptr-immersive');
    const b = root.querySelector('[data-act="immersive"]');
    if (b) b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  // reveal the trailing next-chapter endcap (swipe/arrow past the last page in paged mode)
  function revealEndcap() {
    if (!endcap) return;
    atEndcap = true;
    updateNavButtons();
    suppressBriefly();
    endcap.scrollIntoView({ behavior: 'smooth', inline: 'center', block: mode === 'scroll' ? 'start' : 'nearest' });
  }

  // scrubber thumbnails: click to jump (goToIndex is authoritative — sets cur + saves)
  root.querySelectorAll('.ptr-thumb').forEach((t, ti) => {
    t.addEventListener('click', () => goToIndex(ti, 'smooth'));
  });

  // keyboard: ←/→ page (rtl-aware), space = forward, v = toggle view, f = immersive
  document.addEventListener('keydown', (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); step(!rtl); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(rtl); }
    else if (e.key === ' ') { e.preventDefault(); step(true); }
    else if (e.key.toLowerCase() === 'v') { root.querySelector('[data-act="mode"]')?.click(); }
    else if (e.key.toLowerCase() === 'f') { toggleImmersive(); }
    else if (e.key === 'Escape' && document.body.classList.contains('ptr-immersive')) { toggleImmersive(); }
  });

  // ── initial position: end-sentinel > hash > resume(this chapter) > first page ─────────────
  function initialIndex() {
    const h = location.hash.replace(/^#/, '');
    if (h === END_HASH) return pages.length - 1;   // arrived via Prev from the next chapter → last page
    if (h) { const i = pages.findIndex((p) => p.dataset.page === h); if (i >= 0) return i; }
    try {
      const saved = JSON.parse(get(K.pos, 'null'));
      if (saved && saved.chapter === chapterId) {
        const i = pages.findIndex((p) => p.dataset.page === saved.page);
        if (i >= 0) return i;
      }
    } catch (e) {}
    return 0;
  }

  applyLayout();
  cur = initialIndex();
  onPageChange();
  // jump without animation on first paint (after layout settles)
  requestAnimationFrame(() => requestAnimationFrame(() => goToIndex(cur, 'auto')));
  window.addEventListener('resize', () => { if (spread === 'auto') applyLayout(); });
}
