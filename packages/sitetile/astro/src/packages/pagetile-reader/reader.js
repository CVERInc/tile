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
    const to = focusTarget();   // here, not only in updateTaps a frame later: scroll mode hides every zone at once
    root.dataset.mode = mode;
    root.dataset.spread = spreadOn() ? 'on' : 'off';
    moveFocus(to);
    dropZones();
    const mb = root.querySelector('[data-act="mode"]');
    if (mb) mb.setAttribute('aria-pressed', mode === 'scroll' ? 'true' : 'false');
    // keep the current page in view across a layout change
    requestAnimationFrame(() => goToIndex(cur, 'auto'));
  }

  // ── navigation ─────────────────────────────────────────────────────────────
  // Spread pairing models a real book: page 0 is a LONE cover, then pages pair up
  // (1,2)(3,4)… — so `pairLeft(i)` is the left (binding-start) page of i's pair.
  // With the author's `data-back-cover="true"` the last page is a back cover: it stands alone too,
  // centred, whatever the page count (see blankPage for the page that may leave without a partner).
  const backAt = root.dataset.backCover === 'true' && pages.length > 1 ? pages.length - 1 : -1;
  const isLone = (i) => i === 0 || i === backAt;
  const pairLeft = (i) => (i <= 0 ? 0 : i === backAt ? i : i - ((i + 1) % 2));   // 1→1,2→1,3→3,4→3
  // Where one step leads from cur, before the chapter's ends are considered.
  function stepFrom(forward) {
    if (!spreadOn()) return cur + (forward ? 1 : -1);
    if (!forward) { const pl = pairLeft(cur); return pl <= 1 ? 0 : pairLeft(pl - 1); }
    const next = cur === 0 ? 1 : pairLeft(cur) + 2;
    return backAt < 0 ? next : Math.min(next, backAt);
  }
  // Programmatic moves are AUTHORITATIVE: they set `cur` and suppress the observer for a
  // beat so the reflow/scroll they trigger can't clobber the position (the bug that reset
  // resume to page 1 on every mode toggle). Free user-scrolling still updates via the observer.
  let suppress = false, suppressT = null;
  let atEndcap = false;   // showing the trailing next-chapter panel (past the last page)
  let waiting = null;     // { target, forward }: a turn held for its pictures (step), at most TURN_WAIT_MS
  function suppressBriefly(ms) { suppress = true; clearTimeout(suppressT); suppressT = setTimeout(() => { suppress = false; }, ms || 700); }
  // Reduce Motion, paged mode only: a move the reader makes itself lands at once, the thumbnail strip's
  // centring included. Read at every move, so a change of the setting while the page is open is honoured
  // by the next one. That covers 'auto' too: the track's own CSS scroll-behavior would make it a glide.
  // A finger's scroll is the browser's. Scroll mode keeps its smooth moves, strip included.
  const reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const calm = () => !!(reduceMotion && reduceMotion.matches);
  const glide = () => (calm() ? 'instant' : 'smooth');
  function goToIndex(i, behavior) {
    i = Math.max(0, Math.min(pages.length - 1, i));
    const el = pages[i];
    if (!el) return;
    landTurn();          // direct jumps and layout changes must not retain an old leaf over the destination
    dropPeek();
    waiting = null;       // a move made now outranks a turn still waiting for its pictures
    cur = i;
    atEndcap = false;     // moved back onto a real page
    suppressBriefly();
    onPageChange();
    if (mode === 'scroll') {
      el.scrollIntoView({ behavior: behavior || 'smooth', block: 'start' });
      return;
    }
    if (calm()) behavior = 'instant';
    if (spreadOn() && !isLone(i)) {
      // spread: align the LEFT page of the pair to the reading edge → clean two-up, no slivers.
      // (`inline:start` is direction-aware, so under CSS direction:rtl it aligns to the right.)
      pages[pairLeft(i)].scrollIntoView({ behavior: behavior || 'smooth', inline: 'start', block: 'nearest' });
    } else {
      // a lone cover, front or back (spread), or single paged: center it. inline:center is direction-aware.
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
    const target = stepFrom(forward);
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
  // turning on the spine: in a spread the page on the turning side swings over in 3D, and its back
  // is the next pair's facing page — the one it lands on, as in a real book. The cover turns the same
  // way while the book travels (turnLone); one page at a time turns to edge-on (turnSingle). It is
  // drawn over the stage while the track underneath has already jumped to the destination, so the
  // reader's own state (cur, progress, resume, the observer) moves exactly as it did before and
  // nothing about paging depends on the animation having run.
  //
  // A SWIPE is not this. A finger dragging the track is the native scroll-snap slide, which follows
  // the finger and never makes someone who is flicking through twenty pages wait for a show.
  //
  // Ours, not a library: the corner-peel kind (a curl that tracks the finger) is ~125 KB of geometry
  // in the one maintained-looking open-source option, last released 2022. A hinge turn is a
  // rotateY, two faces and two shades; owning it costs less than depending on it.
  //
  // It stands down — and the old slide plays — whenever the turn has no honest shape: scroll mode,
  // the author's `data-turn="slide"`, the system's Reduce Motion, a photobook's cover in a spread
  // (coverSlides), an odd last page that is not a back cover (no facing pair to turn), crossing a
  // chapter, or a picture still missing after a short wait (TURN_WAIT_MS; the neighbouring pictures are readied ahead, so that wait is rarely needed).
  const TURN_MS = 620;
  // A face's shade across a turn from a0 to a1 degrees of fold, as keyframes in the rotation's own
  // eased progress: the shade follows the paper's angle — peak * (1 - cos) — not the clock, so a page
  // that has barely lifted is barely shaded. A face turned away carries none: Safari lets a hidden
  // face's shade show through, and a hidden side needs no shade.
  const SHADE_PEAK = 0.32;
  function shadeFrames(back, a0, a1) {
    const n = 20, out = [];
    const at = (a) => { const fold = back ? 180 - a : a; return SHADE_PEAK * (1 - Math.cos(fold * Math.PI / 180)); };
    const seen = (a) => (back ? a > 90 : a < 90);
    for (let i = 0; i <= n; i++) {
      const p = i / n, a = a0 + (a1 - a0) * p;
      if (i > 0) {
        const prev = a0 + (a1 - a0) * (i - 1) / n;
        if ((prev - 90) * (a - 90) < 0 || (a === 90 && prev !== 90)) {       // the face flips inside this step
          const q = (i - 1 + (90 - prev) / (a - prev)) / n;
          const before = seen(prev) ? SHADE_PEAK : 0, after = seen(prev) ? 0 : SHADE_PEAK;
          out.push({ offset: q, opacity: before }, { offset: q, opacity: after });
          if (a === 90) continue;
        }
      }
      if (a === 90) continue;
      out.push({ offset: p, opacity: seen(a) ? at(a) : 0 });
    }
    return out;
  }
  const SINGLE_MS = 420;
  // The author's choice (data-turn), and only that. The reader once had a flip/slide button; a choice
  // it stored in the browser is not read, or it would hold someone in slide with no way back.
  const turnStyle = root.dataset.turn === 'slide' ? 'slide' : 'flip';   // 'flip' | 'slide'
  const stage = root.querySelector('.ptr-stage');
  let turning = null;   // { anims, layer, cleanup? } while a leaf is in the air

  // Land the leaf in flight at once. A second tap mid-turn means "and the next one" — it must not
  // wait, and it must not start from a page the reader has already left.
  function landTurn() {
    if (!turning) return;
    turning.anims.forEach((a) => { try { a.cancel(); } catch (e) {} });
    turning.layer.remove();
    if (turning.cleanup) turning.cleanup();
    turning = null;
    dropZones();
    setTimeout(startPeek, 80);   // the mouse may still rest on a page: lift the next one
  }
  const loadedImg = (i) => {
    const im = pages[i] && pages[i].querySelector('img');
    return im && im.complete && im.naturalWidth > 0 ? im : null;
  };
  // The page before a back cover may be a left-hand page with nothing to face. A blank sheet of paper
  // is put beside it, so the last leaf has a front (this paper) and a back (the back cover). It is not
  // one of the reader's pages: no number, no thumbnail, no place to land. Only a spread shows it (CSS).
  // The sheet is a <canvas> because it must lie exactly as its partner's picture does, whatever the
  // stage does to that: a canvas has a size of its own and is fitted like an image, with nothing to load.
  let blankSheet = null;
  function sizeBlank() {
    const im = blankSheet && pages[backAt - 1].querySelector('img');
    if (!im || !im.naturalWidth || (blankSheet.width === im.naturalWidth && blankSheet.height === im.naturalHeight)) return;
    blankSheet.width = im.naturalWidth; blankSheet.height = im.naturalHeight;
  }
  function blankPage() {
    if (backAt < 1 || backAt % 2) return;                  // pairs start at an odd index: nothing is left over
    const partner = pages[backAt - 1], blank = partner.cloneNode(false);   // a clone keeps the page's own styles
    blank.classList.add('ptr-blank');
    delete blank.dataset.page; delete blank.dataset.idx; delete blank.dataset.kind;
    if (photobook) blank.dataset.kind = 'mat';             // the whole page is the paper
    blank.removeAttribute('style');
    blank.setAttribute('aria-hidden', 'true');
    blankSheet = document.createElement('canvas');
    blankSheet.className = 'ptr-leaf-paper';
    blank.append(blankSheet);
    pages[backAt].before(blank);
    sizeBlank();
    const im = partner.querySelector('img');
    if (im) im.addEventListener('load', sizeBlank);
  }
  blankPage();
  // The drawn box of an <img> with object-fit: contain — the picture, not the letterboxed element —
  // in stage coordinates, so the leaf hinges on the page's real edge rather than the stage's.
  function pictureBox(im, stageRect) {
    const r = im.getBoundingClientRect();
    const nw = im.naturalWidth || im.width, nh = im.naturalHeight || im.height;   // the blank sheet has only the latter
    const k = Math.min(r.width / nw, r.height / nh);
    const w = nw * k, h = nh * k;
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
    if (isLone(pl) || pl + 1 >= pages.length) return null;   // a lone cover, or an odd last page
    sizeBlank();
    const a = loadedImg(pl), b = pl + 1 === backAt ? blankSheet : loadedImg(pl + 1);
    if (!a || !b) return null;
    return a.getBoundingClientRect().left <= b.getBoundingClientRect().left ? { left: a, right: b } : { left: b, right: a };
  }
  function face(cls, im) {
    if (im && im === blankSheet) { cls += ' ptr-leaf-paper'; im = null; }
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
      const lie = (copy, el) => {
        const pr = fig.getBoundingClientRect(), r = el.getBoundingClientRect();
        place(copy, { left: r.left - pr.left, top: r.top - pr.top, width: r.width, height: r.height });
      };
      if (f.dataset.kind === 'mat') lie(f.firstChild, im);
      // The page's words turn with it, in the box and at the line they are read at. On a full page the
      // CSS lays them along the bottom edge of the face as it does on the page.
      const words = fig.querySelector('.ptr-words');
      if (words) {
        const copy = words.cloneNode(true);
        copy.setAttribute('aria-hidden', 'true');
        copy.setAttribute('tabindex', '-1');   // a browser gives a box that scrolls a tab stop of its own
        if (f.dataset.kind === 'mat') lie(copy, words);
        f.append(copy);
        // a copy can be scrolled only once it is in the document: after this task, before it is painted
        if (words.scrollTop) Promise.resolve().then(() => { copy.scrollTop = words.scrollTop; });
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

  // A photobook's cover, front or back, slides in a spread. At rest it fills the whole stage, two pages
  // wide, while a leaf is one page wide: drawn on a leaf, its photo would be cut in half on the way.
  const coverSlides = (target) => photobook && spreadOn() && (isLone(cur) || isLone(target));
  // Everything a turn needs except its pictures.
  function flipPossible() {
    if (mode !== 'paged' || turnStyle !== 'flip' || !stage) return false;
    if (reduceMotion && reduceMotion.matches) return false;
    return typeof Element.prototype.animate === 'function';
  }
  // The pages a spread shows at i, by index: a pair (or a page and the blank sheet), or a cover alone.
  // Empty for an odd last page, which no turn draws.
  function shownAt(i) {
    const pl = pairLeft(i);
    if (isLone(pl)) return [pl];
    if (pl + 1 === backAt) return [pl];
    return pl + 1 < pages.length ? [pl, pl + 1] : [];
  }
  // The pictures a turn to `target` would draw that are still on their way. Empty when the turn has
  // no shape whatever the pictures do (an odd last page), and for a picture that has finished without
  // pixels (broken): waiting cannot help either, so those slide at once.
  const TURN_WAIT_MS = 350;
  function unreadyFor(target) {
    if (target < 0 || target >= pages.length || target === cur || coverSlides(target)) return [];
    let idx;
    if (spreadOn()) {
      if (isLone(cur) && isLone(target)) return [];        // two covers and nothing between: no turn has that shape
      const now = shownAt(cur), next = shownAt(target);
      if (!now.length || !next.length) return [];
      idx = [...now, ...next];
    } else idx = [cur, target];
    return idx.map((i) => pages[i].querySelector('img')).filter((im) => im && !im.complete);
  }

  // The page under the mouse lifts a little — "this turns". A click carries on from the lifted angle.
  // Only where a click turns the page it lands on (data-taps="pages").
  const PEEK_DEG = 14, PEEK_MS = 240;
  let peek = null, hoverFwd = null;   // hoverFwd: true / false while the mouse rests on a page band
  function stepTarget(forward) {
    if (atEndcap || (forward && cur >= pages.length - 1) || (!forward && cur === 0)) return -1;
    return stepFrom(forward);
  }
  function paperColour() {
    for (let el = stage; el; el = el.parentElement) {
      const c = getComputedStyle(el).backgroundColor;
      if (c && c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)') return c;
    }
    return '#fff';
  }
  const peekDeg = (p) => { let k = 1; try { k = p.anim.effect.getComputedTiming().progress; } catch (e) {} return p.from + (p.to - p.from) * (k == null ? 1 : k); };
  const peekTurn = (p, deg) => 'perspective(2400px) rotateY(' + p.sign * deg + 'deg)';
  function dropPeek() {
    if (!peek) return null;
    const p = peek, deg = peekDeg(p);
    peek = null;
    try { p.anim.cancel(); } catch (e) {}
    p.layer.remove();
    return { forward: p.forward, deg };
  }
  function startPeek() {
    if (hoverFwd === null || turning || waiting) return;
    if (peek) { if (peek.forward === hoverFwd && !peek.leaving) return; dropPeek(); }
    if (root.dataset.taps !== 'pages' || !flipPossible()) return;
    const forward = hoverFwd, target = stepTarget(forward);
    if (target < 0 || target >= pages.length || coverSlides(target)) return;   // what slides does not lift
    const towardRight = forward !== rtl, side = towardRight ? 'right' : 'left', other = towardRight ? 'left' : 'right';
    let leafImg, underImg = null, backImg = null;
    if (!spreadOn()) {
      if (!forward) return;                                // one page: only the page in view can lift
      leafImg = loadedImg(cur); underImg = loadedImg(target);
      if (!leafImg || !underImg) return;
    } else {
      const now = facing(cur), next = facing(target);
      if (now && next) { leafImg = now[side]; underImg = next[side]; backImg = next[other]; }
      else if (next && isLone(cur)) { leafImg = loadedImg(cur); underImg = next[side]; backImg = next[other]; }
      else if (now && isLone(target)) { leafImg = now[side]; backImg = loadedImg(target); }
      if (!leafImg || !backImg) return;
    }
    const box = sheetBox(leafImg, stage.getBoundingClientRect());
    const layer = document.createElement('div');
    layer.className = 'ptr-turn ptr-peek';
    const under = face('ptr-leaf-stay', underImg);
    if (!underImg) under.style.background = paperColour();   // nothing lies under the first or last leaf
    place(under, box);
    const leaf = document.createElement('div');
    leaf.className = 'ptr-leaf ' + (towardRight ? 'ptr-hinge-left' : 'ptr-hinge-right');
    leaf.style.transformOrigin = towardRight ? 'left center' : 'right center';
    place(leaf, box);
    leaf.append(face('ptr-leaf-front', leafImg));
    if (backImg) leaf.append(face('ptr-leaf-back', backImg));
    layer.append(under, leaf);
    stage.append(layer);
    const p = { layer, leaf, forward, sign: towardRight ? -1 : 1, from: 0, to: PEEK_DEG, leaving: false, anim: null };
    p.anim = leaf.animate([{ transform: peekTurn(p, 0) }, { transform: peekTurn(p, PEEK_DEG) }], { duration: PEEK_MS, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'both' });
    peek = p;
  }
  function endPeek() {
    const p = peek;
    if (!p || p.leaving) return;
    const deg = peekDeg(p);
    try { p.anim.cancel(); } catch (e) {}
    p.from = deg; p.to = 0; p.leaving = true;
    p.anim = p.leaf.animate([{ transform: peekTurn(p, deg) }, { transform: peekTurn(p, 0) }], { duration: PEEK_MS, easing: 'ease-out', fill: 'both' });
    p.anim.finished.then(() => { if (peek === p) { p.layer.remove(); peek = null; } }, () => {});
  }
  // Follow the mouse itself, not enter/leave: the bands change size under a resting mouse when the
  // book opens, and then no enter event comes. A mouse sends several moves a frame; only the last one
  // counts, once a frame, and the bands are measured only after something may have moved them
  // (dropZones: a resize, a scroll of the document, a layout change, a page change, a turn's end).
  let zones = null, mouseAt = null;
  function dropZones() { zones = null; }
  function followMouse() {
    const at = mouseAt;
    mouseAt = null;
    if (!at) return;                                       // it left within the frame
    // The bands take no pointer (a tap lands on the track and is resolved by box); so is a hover.
    if (!zones) zones = taps.map((b) => ({ b, r: b.getBoundingClientRect() }));
    const hit = mode === 'paged' ? zones.find((z) => inBox(z.r, at.x, at.y)) : null, tap = hit ? hit.b : null;
    // a mouse still sees which way a click will turn: the zone's own cursor
    if (at.mouse) track.style.cursor = tap ? getComputedStyle(tap).cursor : '';
    const want = tap && !tap.classList.contains('ptr-tap-center') ? tap.classList.contains('ptr-tap-fwd') : null;
    if (want === hoverFwd) { if (want !== null && !peek) startPeek(); return; }
    hoverFwd = want;
    if (want === null) endPeek(); else startPeek();
  }
  root.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    if (!mouseAt) requestAnimationFrame(followMouse);
    mouseAt = { x: e.clientX, y: e.clientY, mouse: e.pointerType === 'mouse' };
  }, { passive: true });
  root.addEventListener('pointerleave', () => { mouseAt = null; hoverFwd = null; dropZones(); endPeek(); });
  // A wheel or a trackpad moves the track under a lifted page: let go of it, or it would lie over the
  // page that comes. The next move of the mouse lifts the page then under it. Capture, because a long
  // text scrolls inside its page and that event does not bubble: the lifted copy would hide it moving.
  track.addEventListener('scroll', () => { dropPeek(); }, { passive: true, capture: true });
  // A resize moves the pages under a lifted one as well (with a stored spread choice nothing lays the
  // book out again, so nothing else would let go of it). The next move of the mouse lifts it where it is now.
  // A turn in the air is left alone: its leaf keeps the box it was measured in until it lands (620 ms at most).
  window.addEventListener('resize', () => { dropZones(); dropPeek(); });
  window.addEventListener('scroll', dropZones, { passive: true });

  // One page at a time. Only one side of the book is in view, so a page has nowhere to land: it turns
  // on the spine edge until it stands edge-on — where it cannot be seen — and ends there (a full
  // half-circle would land on empty space, showing a blank back). Going back, the earlier page comes
  // down from edge-on over the one being left.
  function turnSingle(target, forward, sr, startDeg) {
    const curImg = loadedImg(cur), tgtImg = loadedImg(target);
    if (!curImg || !tgtImg) return false;
    const spineLeft = !rtl, sign = spineLeft ? -1 : 1;
    const box = sheetBox(curImg, sr);
    const layer = document.createElement('div');
    layer.className = 'ptr-turn';
    if (!forward) { const stay = face('ptr-leaf-stay', curImg); place(stay, box); layer.append(stay); }
    const leaf = document.createElement('div');
    leaf.className = 'ptr-leaf ' + (spineLeft ? 'ptr-hinge-left' : 'ptr-hinge-right');
    leaf.style.transformOrigin = spineLeft ? 'left center' : 'right center';
    place(leaf, box);
    const front = face('ptr-leaf-front', forward ? curImg : tgtImg);
    leaf.append(front);
    layer.append(leaf);
    stage.append(layer);
    goToIndex(target, 'instant');
    const a0 = forward ? (startDeg || 0) : 90, a1 = forward ? 90 : 0;
    const timing = { duration: SINGLE_MS, easing: forward ? 'cubic-bezier(.45,0,.85,.55)' : 'cubic-bezier(.15,.45,.3,1)', fill: 'both' };
    const anims = [
      leaf.animate([{ transform: 'perspective(2400px) rotateY(' + sign * a0 + 'deg)' }, { transform: 'perspective(2400px) rotateY(' + sign * a1 + 'deg)' }], timing),
      front.querySelector('.ptr-leaf-shade').animate([{ opacity: SHADE_PEAK * (1 - Math.cos(a0 * Math.PI / 180)) }, { opacity: SHADE_PEAK * (1 - Math.cos(a1 * Math.PI / 180)) }], timing),
    ];
    turning = { anims, layer };
    anims[0].finished.then(() => { if (turning && turning.layer === layer) landTurn(); }, () => {});
    return true;
  }

  // Opening and closing the book, at either end. A cover rests centred, alone; a closed book's spine
  // is at that page's edge. So the cover turns on its spine edge like any other page while the whole
  // book travels between "closed, centred" and "open, spine centred". What lies under it travels with it.
  function turnLone(target, towardRight, sr, now, next, startDeg) {
    if (!now === !next) return false;                      // exactly one end is a facing pair
    const side = towardRight ? 'right' : 'left', other = towardRight ? 'left' : 'right';
    const opening = !now, lone = opening ? cur : target;
    // The covers only. An odd last page that is not a back cover slides: it does not rest centred, so
    // there is no closed book for it to travel to.
    if (!isLone(lone)) return false;
    const loneImg = loadedImg(lone);
    if (!loneImg) return false;
    const pre = opening ? { lone: sheetBox(loneImg, sr) } : { leaf: sheetBox(now[side], sr), stay: sheetBox(now[other], sr) };
    goToIndex(target, 'instant');
    const layer = document.createElement('div');
    layer.className = 'ptr-turn';
    const leaf = document.createElement('div');
    leaf.className = 'ptr-leaf ' + (towardRight ? 'ptr-hinge-left' : 'ptr-hinge-right');
    leaf.style.transformOrigin = towardRight ? 'left center' : 'right center';
    let front, back, from = 0, to = 0, hidden;
    if (opening) {
      const leafBox = sheetBox(next[side], sr);
      const under = face('ptr-leaf-stay', next[side]);
      place(under, leafBox); layer.append(under);
      place(leaf, leafBox);
      front = face('ptr-leaf-front', loneImg); back = face('ptr-leaf-back', next[other]);
      from = pre.lone.left - leafBox.left;
      hidden = [next.left, next.right];
    } else {
      const stay = face('ptr-leaf-stay', now[other]);
      place(stay, pre.stay); layer.append(stay);
      place(leaf, pre.leaf);
      front = face('ptr-leaf-front', now[side]); back = face('ptr-leaf-back', loneImg);
      to = sheetBox(loneImg, sr).left - pre.stay.left;
      hidden = [loneImg];
    }
    leaf.append(front, back); layer.append(leaf); stage.append(layer);
    const figs = hidden.map((im) => im.closest('.ptr-page'));
    figs.forEach((f) => { f.style.visibility = 'hidden'; });
    const end = towardRight ? -180 : 180;
    const timing = { duration: TURN_MS, easing: 'cubic-bezier(.3,.05,.25,1)', fill: 'both' };
    const anims = [
      leaf.animate([{ transform: 'perspective(2400px) rotateY(' + (towardRight ? -1 : 1) * (startDeg || 0) + 'deg)' }, { transform: 'perspective(2400px) rotateY(' + end + 'deg)' }], timing),
      layer.animate([{ transform: 'translateX(' + from + 'px)' }, { transform: 'translateX(' + to + 'px)' }], timing),
      front.querySelector('.ptr-leaf-shade').animate(shadeFrames(false, startDeg || 0, 180), timing),
      back.querySelector('.ptr-leaf-shade').animate(shadeFrames(true, startDeg || 0, 180), timing),
    ];
    turning = { anims, layer, cleanup: () => figs.forEach((f) => { f.style.visibility = ''; }) };
    anims[0].finished.then(() => { if (turning && turning.layer === layer) landTurn(); }, () => {});
    return true;
  }

  function turnLeaf(target, forward) {
    landTurn();
    const pk = dropPeek();
    const startDeg = pk && pk.forward === forward ? pk.deg : 0;   // a lifted page turns on from where it is
    if (!flipPossible()) return false;
    if (target < 0 || target >= pages.length || target === cur || coverSlides(target)) return false;
    const towardRight = forward !== rtl;   // the turning page sits on this side of the spine
    const sr = stage.getBoundingClientRect();
    let leafImg, stayImg = null, backImg = null;
    if (spreadOn()) {
      const now = facing(cur), next = facing(target);
      if (!now || !next) return turnLone(target, towardRight, sr, now, next, startDeg);
      leafImg = towardRight ? now.right : now.left;     // the page that turns over…
      stayImg = towardRight ? now.left : now.right;     // …the one it lands on, until it lands…
      backImg = towardRight ? next.left : next.right;   // …and what is printed on its back
    } else {
      return turnSingle(target, forward, sr, startDeg);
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
      leaf.animate([{ transform: 'perspective(2400px) rotateY(' + (towardRight ? -1 : 1) * (startDeg || 0) + 'deg)' }, { transform: 'perspective(2400px) rotateY(' + end + 'deg)' }], timing),
      // Share the rotation's eased progress: offset .5 is 90 degrees, which this curve reaches
      // before half the elapsed time. Delaying the back shade by TURN_MS / 2 left it unshaded
      // for 110 ms after the face flipped, then snapped it on.
      front.querySelector('.ptr-leaf-shade').animate(shadeFrames(false, startDeg || 0, 180), timing),
      back.querySelector('.ptr-leaf-shade').animate(shadeFrames(true, startDeg || 0, 180), timing),
    ];
    turning = { anims, layer };
    anims[0].finished.then(() => { if (turning && turning.layer === layer) landTurn(); }, () => {});
    return true;
  }
  // A finger on the track takes over: whatever is mid-air (or waiting to be) lands now.
  track.addEventListener('pointerdown', () => { landWaiting(); landTurn(); }, { passive: true });
  if (reduceMotion && reduceMotion.addEventListener) reduceMotion.addEventListener('change', () => { landTurn(); dropPeek(); });   // a lifted page is motion too
  root.dataset.turn = turnStyle;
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

  // With a mouse, a click turns the page it lands on: the stage splits in the middle (a spread's
  // spine), and a lone cover, front or back, is one target that opens the book. Full screen is the bar's button and
  // `f`, not a click on the book. This goes by the device, not by the pointer that clicks: a touch on a
  // device that also has a mouse gets the same two halves. Only a device without one keeps the three bands.
  const finePointer = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;
  const tapsOn = () => !!(finePointer && finePointer.matches) && mode === 'paged';
  const tapsAt = () => (!spreadOn() ? 'inside' : cur === 0 ? 'cover' : cur === backAt ? 'back' : 'inside');
  // A zone the CSS is about to hide (display: none) would take the keyboard's focus with it. Focus
  // moves to a zone that stays; with none left, to the reader itself, which can hold focus but is not
  // a tab stop. The arrow keys are heard on the document, so they turn pages from either.
  // In two steps around the change of the attributes. The target is picked BEFORE (by what is about to
  // show) and focused AFTER: the zone that stays may itself be hidden until then, and a hidden element
  // refuses focus. A two-page book with a back cover steps from one cover to the other, and its two
  // zones swap.
  function focusTarget() {
    const a = document.activeElement;
    if (!a || !taps.includes(a)) return null;
    const on = tapsOn(), at = tapsAt(), is = (b, z) => b.classList.contains('ptr-tap-' + z);
    const hidden = (b) => mode !== 'paged' || (on && (is(b, 'center') || (at === 'cover' && is(b, 'back')) || (at === 'back' && is(b, 'fwd'))));
    if (!hidden(a)) return null;
    return taps.find((b) => !hidden(b)) || root;
  }
  function moveFocus(to) {
    if (!to) return;
    if (to === root && !root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
    to.focus({ preventScroll: true });
  }
  function updateTaps() {
    const to = focusTarget();
    if (tapsOn()) { root.dataset.taps = 'pages'; root.dataset.at = tapsAt(); }
    else {
      delete root.dataset.taps; delete root.dataset.at;
      dropPeek();         // no mouse any more (or scroll view): nothing would come to lower a lifted page
    }
    moveFocus(to);
    dropZones();
  }
  if (finePointer && finePointer.addEventListener) finePointer.addEventListener('change', updateTaps);
  // A text longer than its box scrolls, and the browser makes it a tab stop for that. Only the pages in
  // view keep theirs: focus on another page's text would pull the track to that page.
  function reachWords() {
    pages.forEach((p, i) => {
      const w = p.querySelector('.ptr-words');
      if (!w) return;
      if (mode === 'scroll' || (spreadOn() ? pairLeft(i) === pairLeft(cur) : i === cur)) w.removeAttribute('tabindex');
      else w.setAttribute('tabindex', '-1');
    });
  }
  function onPageChange() {
    updateTaps();
    reachWords();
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
      if (scrub) scrub.scrollTo({ left: activeThumb.offsetLeft - (scrub.clientWidth - activeThumb.clientWidth) / 2, behavior: mode === 'scroll' ? 'smooth' : glide() });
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
  // tap zones: edge = page turn (CSS positions fwd/back per direction), center = toggle chrome (touch
  // only: with a mouse the CSS leaves no center zone, see updateTaps)
  root.querySelector('.ptr-tap-fwd')?.addEventListener('click', () => step(true));
  root.querySelector('.ptr-tap-back')?.addEventListener('click', () => step(false));
  root.querySelector('.ptr-tap-center')?.addEventListener('click', () => toggleImmersive());
  // The tap zones are buttons for the keyboard and assistive tech, but they take no pointer (CSS):
  // laid over the track, they caught every finger that touched the page, so a swipe never reached
  // the scroller. A pointer tap lands on the track instead and is resolved here to the zone whose box
  // it fell in — the boxes are still laid out, and still placed per direction by the CSS. A drag is
  // not a tap; a link or button inside the track (the next-chapter panel) keeps its own click.
  const taps = Array.from(root.querySelectorAll('.ptr-tap'));
  const inBox = (r, x, y) => r.width > 0 && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  const tapAt = (x, y) => taps.find((b) => inBox(b.getBoundingClientRect(), x, y));
  let downAt = null;
  track.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; }, { passive: true });
  track.addEventListener('click', (e) => {
    if (mode !== 'paged' || e.defaultPrevented) return;
    if (e.target instanceof Element && e.target.closest('a, button, input, select, textarea, label')) return;
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 10) return;
    tapAt(e.clientX, e.clientY)?.click();
  });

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
  root.querySelector('[data-act="immersive"]')?.addEventListener('click', toggleImmersive);
  // immersive close button (top-left, only shown in immersive) — exits full screen
  root.querySelector('[data-act="close"]')?.addEventListener('click', () => {
    if (document.body.classList.contains('ptr-immersive')) toggleImmersive();
  });
  function toggleImmersive() {
    const on = document.body.classList.toggle('ptr-immersive');
    dropZones();
    dropPeek();           // the stage changes height: a lifted copy would keep the box it was measured in
    // A turn in the air is left alone: its leaf keeps the box it was measured in until it lands (620 ms at most).
    const b = root.querySelector('[data-act="immersive"]');
    if (b) b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  // reveal the trailing next-chapter endcap (swipe/arrow past the last page in paged mode)
  function revealEndcap() {
    if (!endcap) return;
    atEndcap = true;
    updateNavButtons();
    suppressBriefly();
    endcap.scrollIntoView({ behavior: mode === 'scroll' ? 'smooth' : glide(), inline: 'center', block: mode === 'scroll' ? 'start' : 'nearest' });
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
