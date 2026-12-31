// Run the fixed reader's real controller against a small DOM stand-in. This checks animation
// generation, lifecycle and hit-testing, not browser compositing; fixtures/pagetile-turn.html is the
// visual check and real-render/pagetile-turn-swipe.smoke.mjs drives a real browser.
//
// The stand-in lays the track out the way the reader's CSS does (a lone page fills the stage, a pair
// halves it, rtl mirrors the row) and places the three hit zones by the same rules, so a test clicks
// a POINT on the track and the reader decides which zone that was. The zones take no pointer in the
// page: never dispatch on them here, or a test passes for a click no mouse can make.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { defaultKind, parseBook, serializeBook } from '../packages/pagetile/book-core.js';
import { loadReaderBook } from '../packages/sitetile/astro/src/lib/pagetile.mjs';

const SRC = new URL('../packages/sitetile/astro/src/', import.meta.url);
const reader = readFileSync(new URL('packages/pagetile-reader/reader.js', SRC), 'utf8');
const page = readFileSync(new URL('pages/preview/[chapter].astro', SRC), 'utf8');

const STAGE_W = 1200, STAGE_H = 900, PAGE_W = 600, CHROME_H = 90;

// mouse: a fine, hovering pointer. at: the page it opens on. late: page indices whose picture has not
// arrived (r.arrive(i) delivers it). turn: the author's data-turn. stored: extra localStorage entries.
function mount({ rtl = false, spread = false, reduced = false, mouse = false, pages: count = 9, at = 3,
  late = [], turn, stored = {}, photobook = false, backCover } = {}) {
  const animations = [], frames = [], media = new Map(), win = new Map(), doc = new Map();
  let timers = [], clock = 0, timerId = 0, scroll = 0, stageH = STAGE_H;
  const zoneReads = { count: 0 };
  const listen = (map) => (type, fn) => map.set(type, [...(map.get(type) || []), fn]);

  class Element {
    constructor() {
      this.children = []; this.parentElement = null; this.dataset = {}; this.className = ''; this.listeners = new Map();
      this.attributes = new Map();
      this.style = { setProperty(k, v) { this[k] = v; }, getPropertyValue(k) { return this[k] || ''; } };
      const el = this, list = () => el.className.split(' ').filter(Boolean);
      this.classList = {
        contains: (c) => list().includes(c),
        add: (c) => { if (!list().includes(c)) el.className = [...list(), c].join(' '); },
        remove: (c) => { el.className = list().filter((x) => x !== c).join(' '); },
        toggle: (c) => { const on = !list().includes(c); on ? this.classList.add(c) : this.classList.remove(c); return on; },
      };
    }
    cloneNode() { const c = new this.constructor(); c.className = this.className; c.dataset = { ...this.dataset }; return c; }
    removeAttribute() {}
    get firstChild() { return this.children[0] || null; }
    append(...children) { for (const c of children) { this.children.push(c); c.parentElement = this; } }
    before(el) { const sibs = this.parentElement.children; sibs.splice(sibs.indexOf(this), 0, el); el.parentElement = this.parentElement; }
    remove() { if (!this.parentElement) return; this.parentElement.children = this.parentElement.children.filter((c) => c !== this); this.parentElement = null; }
    matches(sel) {
      if (sel.includes(',')) return sel.split(',').some((s) => this.matches(s.trim()));
      if (sel === 'img') return this instanceof Image;
      if (sel.startsWith('.')) {
        const [cls, kind] = sel.slice(1).split('[');
        return this.classList.contains(cls) && (!kind || this.dataset.kind === 'flow');
      }
      const act = /^\[data-act="(.*)"\]$/.exec(sel);
      return !!act && this.dataset.act === act[1];
    }
    closest(sel) { for (let e = this; e; e = e.parentElement) if (e.matches(sel)) return e; return null; }
    querySelectorAll(sel) { return this.children.flatMap((c) => [...(c.matches(sel) ? [c] : []), ...c.querySelectorAll(sel)]); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    addEventListener(type, fn) { listen(this.listeners)(type, fn); }
    // bubbles, except the enter/leave kind
    dispatch(type, data = {}) {
      const e = { target: this, pointerType: 'mouse', defaultPrevented: false, preventDefault() {}, ...data };
      for (let el = this; el; el = type === 'pointerleave' ? null : el.parentElement) for (const fn of el.listeners.get(type) || []) fn(e);
    }
    click() { this.dispatch('click'); }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    hasAttribute(k) { return this.attributes.has(k); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    // As a browser: an element that is not shown at this moment, or is disabled, or cannot hold focus
    // at all, refuses it, and focus stays where it was.
    focus() { if (focusable(this)) document.activeElement = this; }
    scrollTo() {}
    scrollIntoView(options) {
      this.lastScroll = options;
      const { offset, width } = cell(this);
      scroll = options.inline === 'start' ? offset : offset + width / 2 - STAGE_W / 2;
    }
    getBoundingClientRect() { return boxOf(this); }
    animate(keyframes, timing) {
      let finish, reject;
      const finished = new Promise((resolve, rej) => { finish = resolve; reject = rej; });
      // Real WAAPI rejects cancelled finished promises. Observe the shade promises in the harness
      // so cancellation does not create test-runner unhandled rejections.
      finished.catch(() => {});
      // Copied: arrays and objects made inside the vm are never deep-equal to this realm's.
      const a = { target: this, keyframes: Array.from(keyframes, (k) => ({ ...k })), timing: { ...timing }, finished, finish, cancelled: false, progress: 1,
        effect: { getComputedTiming: () => ({ progress: a.progress }) },
        cancel() { this.cancelled = true; reject(new Error('cancelled')); } };
      animations.push(a);
      return a;
    }
  }
  class Image extends Element {
    constructor() { super(); this.complete = true; this.naturalWidth = PAGE_W; this.naturalHeight = STAGE_H; this.src = 'page.svg'; }
    decode() { return this.arrival || Promise.resolve(); }
  }

  // ── layout, as the reader's CSS lays it out ──
  const spreadNow = () => root.dataset.spread === 'on';
  function cellWidth(fig) {
    const figs = track.children;
    if (!spreadNow()) return fig.classList.contains('ptr-blank') ? 0 : STAGE_W;
    return fig === figs[0] || (root.dataset.backCover === 'true' && fig === figs[figs.length - 1]) ? STAGE_W : PAGE_W;
  }
  function cell(fig) {
    let offset = 0;
    for (const f of track.children) { if (f === fig) break; offset += cellWidth(f); }
    return { offset, width: cellWidth(fig) };
  }
  // The stage is as tall as the window lets it be, and taller in full screen, where the chrome is gone.
  const height = () => stageH + (body.classList.contains('ptr-immersive') ? CHROME_H : 0);
  const rect = (left, width) => ({ left, right: left + width, top: 0, bottom: height(), width, height: height() });
  function figBox(fig) {
    const { offset, width } = cell(fig), x = offset - scroll;
    return rect(rtl ? STAGE_W - x - width : x, width);
  }
  const ZONES = ['ptr-tap-back', 'ptr-tap-center', 'ptr-tap-fwd'];
  // display: none, by the page's rules for the zones
  function zoneHidden(cls) {
    const { taps, at } = root.dataset;
    if (root.dataset.mode === 'scroll') return true;
    if (cls === 'ptr-tap-center') return taps === 'pages';
    return taps === 'pages' && at === (cls === 'ptr-tap-back' ? 'cover' : 'back');
  }
  function zoneBox(cls) {
    const flip = (left, width) => rect(rtl ? STAGE_W - left - width : left, width);
    const { taps, at } = root.dataset, none = rect(0, 0), all = rect(0, STAGE_W);
    if (zoneHidden(cls)) return none;
    const edge = taps === 'pages' ? STAGE_W / 2 : STAGE_W * .28;
    if (cls === 'ptr-tap-center') return rect(edge, STAGE_W - 2 * edge);
    if (cls === 'ptr-tap-back') return at === 'back' ? all : flip(0, edge);
    return at === 'cover' ? all : flip(STAGE_W - edge, edge);
  }
  // Buttons hold focus; anything else only with a tabindex. Nothing hidden or disabled does.
  function focusable(el) {
    if (el.hidden || el.hasAttribute('hidden') || el.disabled) return false;
    const zone = ZONES.find((c) => el.classList.contains(c));
    if (zone) return !zoneHidden(zone);
    return el.dataset.act !== undefined || el.classList.contains('ptr-thumb') || el.hasAttribute('tabindex');
  }
  function boxOf(el) {
    const zone = ZONES.find((c) => el.classList.contains(c));
    if (zone) { zoneReads.count++; return zoneBox(zone); }
    if (el.classList.contains('ptr-page')) return figBox(el);
    const fig = el.parentElement && el.closest('.ptr-page');
    if (fig) { const b = figBox(fig); return rect(b.left + (b.width - PAGE_W) / 2, PAGE_W); }   // the picture, centred in its cell
    return rect(0, STAGE_W);
  }

  const el = (cls, data = {}) => { const e = new Element(); e.className = cls; e.dataset = data; return e; };
  const root = el('ptr', { book: 'turn-test', chapter: 'chapter', direction: rtl ? 'rtl' : 'ltr',
    ...(turn ? { turn } : {}), ...(backCover ? { backCover } : {}), ...(photobook ? { source: 'photobook' } : {}) });
  const stage = el('ptr-stage'), track = el('ptr-track'), body = el('');
  root.append(stage); stage.append(track);
  for (const z of ['back', 'center', 'fwd']) stage.append(el('ptr-tap ptr-tap-' + z));
  const pages = Array.from({ length: count }, (_, i) => {
    const fig = el('ptr-page', { page: 'p' + i });
    const im = new Image(); im.src = 'p' + i + '.svg';
    if (late.includes(i)) {
      im.complete = false; im.naturalWidth = 0;
      im.arrival = new Promise((res) => { im.arrive = () => { im.complete = true; im.naturalWidth = PAGE_W; im.dispatch('load'); res(); }; });
    }
    fig.append(im); track.append(fig); return fig;
  });
  for (const act of ['next', 'prev', 'mode', 'spread', 'turn', 'immersive']) root.append(el('', { act }));
  for (let i = 0; i < pages.length; i++) root.append(el('ptr-thumb'));
  const query = (q) => {
    if (!media.has(q)) media.set(q, { matches: q.includes('reduced-motion') ? reduced : q.includes('pointer: fine') ? mouse : false,
      addEventListener(type, fn) { this.change = fn; } });
    return media.get(q);
  };
  const storage = new Map([['ptr-spread:turn-test', spread ? 'on' : 'off'], ...Object.entries(stored)]);
  const document = { querySelector: () => root, createElement: () => new Element(), addEventListener: listen(doc), body, activeElement: body };
  const context = { document, Element, Image, defaultKind,
    getComputedStyle: () => ({ cursor: 'pointer', backgroundColor: 'rgb(255, 255, 255)' }),
    window: { innerWidth: STAGE_W, matchMedia: query, addEventListener: listen(win) },
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    location: { hash: '#p' + at }, history: { replaceState() {} },
    setTimeout: (fn, ms = 0) => { timers.push({ id: ++timerId, at: clock + ms, fn }); return timerId; },
    clearTimeout: (id) => { timers = timers.filter((t) => t.id !== id); },
    requestAnimationFrame: (fn) => frames.push(fn),
    IntersectionObserver: class { observe() {} disconnect() {} },
  };
  // Only strip the static import; execute the entire controller and supply its real dependency.
  vm.runInNewContext(reader.replace(/^import .*defaultKind.*;$/m, ''), context, { filename: 'reader.js' });
  const flushFrames = () => { while (frames.length) frames.shift()(); };
  flushFrames();
  return { root, stage, track, animations, pages, storage, body, zoneReads, flushFrames,
    click: (act) => root.querySelector(`[data-act="${act}"]`).click(),
    key: (key) => { for (const fn of doc.get('keydown') || []) fn({ key, target: body, preventDefault() {} }); },
    windowEvent: (type) => { for (const fn of win.get(type) || []) fn({}); },
    // the window was made this tall: the stage follows, and the window says so
    resize(h) { stageH = h; this.windowEvent('resize'); },
    focused: () => document.activeElement,
    zone: (name) => stage.querySelector('.ptr-tap-' + name),
    move: (x, pointerType = 'mouse') => track.dispatch('pointermove', { clientX: x, clientY: 450, pointerType }),
    hover(x, pointerType) { this.move(x, pointerType); flushFrames(); },
    leave: () => root.dispatch('pointerleave'),
    clickAt(x, pointerType = 'mouse') {
      track.dispatch('pointerdown', { clientX: x, clientY: 450, pointerType });
      track.dispatch('click', { clientX: x, clientY: 450, pointerType });
    },
    advance(ms) {
      clock += ms;
      for (let due; (due = timers.filter((t) => t.at <= clock).sort((a, b) => a.at - b.at)[0]);) { timers = timers.filter((t) => t !== due); due.fn(); }
    },
    arrive: (i) => pages[i].querySelector('img').arrive(),
    reduce() { const m = query('(prefers-reduced-motion: reduce)'); m.matches = true; m.change(); },
    // the mouse is unplugged (or plugged in): the device's answer changes, and the reader is told
    pointer(fine) { const m = query('(hover: hover) and (pointer: fine)'); m.matches = fine; m.change(); },
    immersive: () => body.classList.contains('ptr-immersive'),
    at: () => Number(JSON.parse(storage.get('ptr-pos:turn-test')).page.slice(1)),
    // the turn in the air: its layer, its effects by the element they move, and what each face shows
    turn() {
      const layer = stage.querySelectorAll('.ptr-turn').find((l) => !l.classList.contains('ptr-peek'));
      if (!layer) return null;
      const leaf = layer.querySelector('.ptr-leaf'), front = layer.querySelector('.ptr-leaf-front');
      const back = layer.querySelector('.ptr-leaf-back'), stay = layer.querySelector('.ptr-leaf-stay');
      const on = (e) => (e ? animations.find((a) => a.target === e && !a.cancelled) || null : null);
      const shade = (f) => (f ? on(f.querySelector('.ptr-leaf-shade')) : null);
      const shows = (f) => (f ? (f.querySelector('img') ? f.querySelector('img').src.replace('.svg', '') : 'paper') : null);
      return { layer, leaf, rotation: on(leaf), travel: on(layer), frontShade: shade(front), backShade: shade(back),
        front: shows(front), back: shows(back), stay: shows(stay) };
    },
    peek: () => stage.querySelector('.ptr-peek'),
  };
}
const tick = () => new Promise((r) => setImmediate(r));
const degrees = (keyframe) => Number(/rotateY\((-?[\d.]+)deg\)/.exec(keyframe.transform)[1]);
const shift = (keyframe) => Number(/translateX\((-?[\d.]+)px\)/.exec(keyframe.transform)[1]);
// After a turn: no layer of any kind, nothing left hidden, no effect still running.
function assertClean(r, where = '') {
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 0, `${where}: a turn layer was left behind`);
  assert.deepEqual(r.pages.filter((p) => p.style.visibility).map((p) => p.dataset.page), [], `${where}: pages left hidden`);
  assert.ok(r.animations.every((a) => a.cancelled), `${where}: an effect is still running`);
}
async function finish(r, where) {
  r.turn().rotation.finish(); await tick();
  assertClean(r, where);
}

// CSS cubic-bezier is parametric: invert x before evaluating y (time is not the parameter).
const bezier = (u, a, b) => 3 * (1 - u) ** 2 * u * a + 3 * (1 - u) * u ** 2 * b + u ** 3;
function inverse(value, a, b) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (bezier(mid, a, b) < value) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
function curve(easing) {
  const [x1, y1, x2, y2] = easing.match(/[\d.]+/g).map(Number);
  return { at: (t) => bezier(inverse(t, x1, x2), y1, y2), time: (p) => bezier(inverse(p, y1, y2), x1, x2) };
}
function opacityAt(animation, ms) {
  const { keyframes, timing } = animation;
  let t = (ms - (timing.delay || 0)) / timing.duration;
  if (t < 0 && !['both', 'backwards'].includes(timing.fill)) return 0;
  if (t > 1 && !['both', 'forwards'].includes(timing.fill)) return 0;
  t = curve(timing.easing).at(Math.max(0, Math.min(1, t)));
  const frames = keyframes.map((k, i) => ({ ...k, offset: k.offset ?? i / (keyframes.length - 1) }));
  const i = Math.max(1, frames.findIndex((k, i) => i > 0 && k.offset >= t));
  const a = frames[i - 1], b = frames[i];
  return b.offset === a.offset ? b.opacity : a.opacity + (b.opacity - a.opacity) * (t - a.offset) / (b.offset - a.offset);
}
const near = (a, b, delta = 1e-8, where = '') => assert.ok(Math.abs(a - b) < delta, `${where} ${a} != ${b}`);

const PEAK = 0.32;
const foldShade = (deg) => PEAK * (1 - Math.cos(deg * Math.PI / 180));
const ways = [false, true].flatMap((rtl) => [false, true].map((forward) => ({ rtl, forward, name: `${rtl ? 'rtl' : 'ltr'}, ${forward ? 'next' : 'prev'}` })));

test('baseline calculation: the unshaded back lasts 110.22 ms, then jumps by .45', () => {
  const easing = 'cubic-bezier(.3,.05,.25,1)', c = curve(easing);
  const flip = c.time(.5) * 620;
  near(flip, 199.78130744127);
  near(180 * c.at(.5), 140.847964271709);
  const timing = { duration: 310, easing, fill: 'forwards' };
  const front = { keyframes: [{ opacity: 0 }, { opacity: .45 }], timing };
  const back = { keyframes: [{ opacity: .45 }, { opacity: 0 }], timing: { ...timing, delay: 310 } };
  near(opacityAt(front, flip), .407538287985575);
  near(opacityAt(back, flip), 0);
  near(310 - flip, 110.21869255873);
  near(opacityAt(back, 310 - 1e-6), 0);
  near(opacityAt(back, 310), .45);
});

// ── 1. no shadow round the leaf ───────────────────────────────────────────────────────────────
test('the turning leaf has no box-shadow', () => {
  const css = /<style>([\s\S]*)<\/style>/.exec(page)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  const leafRules = css.match(/[^{}]*\.ptr-(?:leaf|turn|peek)[^{}]*\{[^{}]*\}/g);
  assert.ok(leafRules.length > 5, 'the leaf rules were not found');
  assert.deepEqual(leafRules.filter((r) => /box-shadow/.test(r)), []);
  assert.ok(!/boxShadow|box-shadow/.test(reader), 'reader.js sets a shadow itself');
});

// ── 2 + 3. the shade follows the fold angle; a face turned away carries none ──────────────────
// Checks a pair of shade effects for a leaf that turns from `start` to 180 degrees.
function checkShade({ frontShade, backShade, rotation }, start) {
  for (const [name, a] of [['front', frontShade], ['back', backShade]]) {
    const back = name === 'back', offsets = a.keyframes.map((k) => k.offset);
    assert.deepEqual(a.timing, rotation.timing, `${name}: same duration, easing, fill, and no delay as the rotation`);
    assert.equal(offsets[0], 0, `${name}: the first offset`);
    assert.equal(offsets.at(-1), 1, `${name}: the last offset`);
    assert.ok(offsets.every((o, i) => i === 0 || o >= offsets[i - 1]), `${name}: offsets go backwards: ${offsets}`);
    // edge-on is one offset with two values: a step, not a ramp
    const flip = (90 - start) / (180 - start), step = a.keyframes.filter((k) => Math.abs(k.offset - flip) < 1e-9);
    assert.deepEqual(step.map((k) => k.opacity), back ? [0, PEAK] : [PEAK, 0], `${name}: the 90-degree point`);
    for (const k of a.keyframes) {
      if (step.includes(k)) continue;
      const angle = start + (180 - start) * k.offset, seen = back ? angle > 90 : angle < 90;
      near(k.opacity, seen ? foldShade(back ? 180 - angle : angle) : 0, 1e-9, `${name} at ${angle} degrees:`);
    }
    assert.ok(a.keyframes.length >= 20, `${name}: too few keyframes to follow a cosine`);
  }
}
for (const { rtl, forward, name } of ways) {
  test(`shade follows the fold, hidden face unshaded: ${name}, spread`, async () => {
    const r = mount({ rtl, spread: true }); r.click(forward ? 'next' : 'prev');
    const t = r.turn();
    assert.equal(r.animations.length, 3);
    assert.equal(degrees(t.rotation.keyframes[1]), forward !== rtl ? -180 : 180);
    assert.equal(t.rotation.timing.duration, 620);
    assert.equal(t.rotation.timing.fill, 'both');
    checkShade(t, 0);
    await finish(r, name);
  });
  // The same two promises read off the clock, one test each, however the keyframes are written.
  const timeline = () => {
    const r = mount({ rtl, spread: true }); r.click(forward ? 'next' : 'prev');
    const t = r.turn(), ease = curve(t.rotation.timing.easing), flip = ease.time(.5) * 620;
    return { t, angle: (ms) => 180 * ease.at(ms / 620), flip, faces: (ms) => (ms < flip ? [t.frontShade, t.backShade] : [t.backShade, t.frontShade]) };
  };
  test(`the face in view is shaded by its angle, millisecond by millisecond: ${name}`, () => {
    const { t, angle, flip, faces } = timeline();
    // barely shaded while barely lifted: a shade that ran along the easing had reached .17 here
    assert.ok(opacityAt(t.frontShade, 110) < .06, `front shade at 110 ms: ${opacityAt(t.frontShade, 110)}`);
    for (let ms = 0; ms <= 620; ms += 1) {
      const fold = ms < flip ? angle(ms) : 180 - angle(ms);
      near(opacityAt(faces(ms)[0], ms), foldShade(fold), 2e-3, `at ${ms} ms:`);
    }
  });
  test(`the face turned away carries no shade: ${name}`, () => {
    const { faces } = timeline();
    for (let ms = 0; ms <= 620; ms += 1) assert.equal(opacityAt(faces(ms)[1], ms), 0, `shaded at ${ms} ms`);
  });
}

// ── 4. the cover opens and closes as a real turn ──────────────────────────────────────────────
for (const rtl of [false, true]) {
  const dir = rtl ? 'rtl' : 'ltr', sign = rtl ? 1 : -1;
  test(`opening the cover: ${dir}`, async () => {
    const r = mount({ rtl, spread: true, at: 0 }); r.click('next');
    const t = r.turn();
    assert.ok(t, 'the cover did not turn');
    assert.deepEqual([t.front, t.back, t.stay], ['p0', 'p1', 'p2'], 'cover, page 2 on its back, page 3 underneath');
    assert.deepEqual(t.rotation.keyframes.map(degrees), [0, sign * 180].map((d) => d || 0));
    assert.equal(t.rotation.timing.duration, 620);
    // the book starts with the cover centred (half a page off the open position) and ends open
    assert.deepEqual(t.travel.keyframes.map(shift), [rtl ? 300 : -300, 0]);
    assert.deepEqual(t.travel.timing, t.rotation.timing);
    assert.equal(t.leaf.style.transformOrigin, rtl ? 'right center' : 'left center', 'hinged on the spine');
    assert.equal(t.leaf.style.left, rtl ? '0px' : '600px');
    checkShade(t, 0);
    // the pages under the travelling book are hidden, or they would show beside it
    assert.deepEqual(r.pages.filter((p) => p.style.visibility === 'hidden').map((p) => p.dataset.page), ['p1', 'p2']);
    assert.equal(r.at(), 1);
    await finish(r, dir);
  });
  test(`closing the cover: ${dir}`, async () => {
    const r = mount({ rtl, spread: true, at: 1 }); r.click('prev');
    const t = r.turn();
    assert.ok(t, 'the cover did not turn');
    assert.deepEqual([t.front, t.back, t.stay], ['p1', 'p0', 'p2']);
    assert.deepEqual(t.rotation.keyframes.map(degrees), [0, -sign * 180].map((d) => d || 0));
    assert.deepEqual(t.travel.keyframes.map(shift), [0, rtl ? 300 : -300]);
    checkShade(t, 0);
    assert.deepEqual(r.pages.filter((p) => p.style.visibility === 'hidden').map((p) => p.dataset.page), ['p0']);
    assert.equal(r.at(), 0);
    await finish(r, dir);
  });
}
// the cover waits for the faces it shows, as every other turn does: at most 350 ms, then it slides
for (const [name, options, act, from, to, faces] of [
  ['opening', { at: 0, late: [1, 2] }, 'next', 0, 1, ['p0', 'p1', 'p2']],
  ['opening, only page 3 late', { at: 0, late: [2] }, 'next', 0, 1, ['p0', 'p1', 'p2']],
  ['closing', { at: 1, late: [0] }, 'prev', 1, 0, ['p1', 'p0', 'p2']],
]) {
  test(`cover pictures late, ${name}: the turn waits for them, then turns`, async () => {
    const r = mount({ spread: true, ...options }); r.click(act); await tick();
    assert.equal(r.at(), from, 'the reader moved before the pictures came'); assert.equal(r.turn(), null);
    for (const i of options.late) { assert.equal(r.turn(), null); r.arrive(i); await tick(); }
    const t = r.turn();
    assert.ok(t, 'it did not turn when they came');
    assert.deepEqual([t.front, t.back, t.stay], faces); assert.equal(r.at(), to);
    r.advance(350); await tick();
    assert.equal(r.turn().layer, t.layer, 'the wait\'s own limit disturbed the turn');
    await finish(r, name);
  });
  test(`cover pictures late, ${name}: past 350 ms it slides`, async () => {
    const r = mount({ spread: true, ...options }); r.click(act); await tick();
    r.advance(349); await tick(); assert.equal(r.at(), from);
    r.advance(1); await tick(); assert.equal(r.at(), to);
    assert.equal(r.animations.length, 0); assertClean(r, name);
  });
}
test('an odd last page still slides', () => {
  const r = mount({ spread: true, pages: 10, at: 7 }); r.click('next');
  assert.equal(r.at(), 9);
  assertClean(r); assert.equal(r.animations.length, 0);
  r.click('prev');
  assert.equal(r.at(), 7); assert.equal(r.animations.length, 0);
  // no turn would draw it, so there is nothing to wait for
  const late = mount({ spread: true, pages: 10, at: 7, late: [9] }); late.click('next');
  assert.equal(late.at(), 9);
});

// ── a photobook: its covers slide in a spread, its inner pages turn ───────────────────────────
// The resting cover fills the whole stage and a leaf is one page wide, so a cover drawn on a leaf would
// have its photo cut in half. real-render/photobook-mat.smoke.mjs samples the slide itself, frame by frame.
function assertSlid(r, to, inline, where) {
  assert.equal(r.at(), to, where);
  assert.equal(r.turn(), null, `${where}: a leaf was drawn`);
  assert.equal(r.animations.length, 0, `${where}: something was animated`);
  assertClean(r, where);
  assert.deepEqual({ ...r.pages[to].lastScroll }, { behavior: 'smooth', inline, block: 'nearest' }, `${where}: the track did not slide there`);
}
for (const rtl of [false, true]) {
  const dir = rtl ? 'rtl' : 'ltr';
  test(`photobook: the cover slides open and shut: ${dir}`, () => {
    const r = mount({ rtl, spread: true, photobook: true, at: 0 });
    r.click('next'); assertSlid(r, 1, 'start', 'opened');
    r.click('prev'); assertSlid(r, 0, 'center', 'closed');
    // a slide waits for no picture
    const late = mount({ rtl, spread: true, photobook: true, at: 0, late: [1, 2] });
    late.click('next'); assertSlid(late, 1, 'start', 'opened before its pictures came');
  });
  test(`photobook: a back cover slides too: ${dir}`, () => {
    for (const count of [9, 10]) {
      const r = mount({ rtl, spread: true, photobook: true, pages: count, at: 7, backCover: 'true' });
      r.click('next'); assertSlid(r, count - 1, 'center', `${count} pages, closed`);
      r.click('prev'); assertSlid(r, 7, 'start', `${count} pages, opened`);
    }
  });
  test(`photobook: inner pages turn as any book's do: ${dir}`, async () => {
    const r = mount({ rtl, spread: true, photobook: true, at: 1 }), sign = rtl ? 1 : -1;
    r.click('next');
    let t = r.turn();
    assert.ok(t, 'the page did not turn');
    assert.deepEqual([t.front, t.back, t.stay], ['p2', 'p3', 'p1']);
    assert.deepEqual(t.rotation.keyframes.map((k) => degrees(k) || 0), [0, sign * 180]);
    checkShade(t, 0);
    await finish(r, 'on'); assert.equal(r.at(), 3);
    r.click('prev');
    t = r.turn();
    assert.deepEqual([t.front, t.back, t.stay], ['p3', 'p2', 'p4']);
    checkShade(t, 0);
    await finish(r, 'back'); assert.equal(r.at(), 1);
  });
}
test('photobook: with a mouse, what slides does not lift, and an inner page does', () => {
  const r = mount({ spread: true, photobook: true, mouse: true, at: 0 });
  r.hover(1000); assert.equal(r.peek(), null, 'the cover lifted');
  r.clickAt(1000); assertSlid(r, 1, 'start', 'clicked open');
  r.hover(200); assert.equal(r.peek(), null, 'the page that slides back to the cover lifted');
  r.hover(1000); assert.ok(r.peek(), 'the inner page did not lift');
});

// ── the author's back cover ───────────────────────────────────────────────────────────────────
// 9 pages: the last one leaves page 8 without a partner, so a blank sheet faces it. 10 pages: the last
// one is over already, and only has to stand alone.
const spreadPages = (r) => r.track.children.filter((f) => { const b = f.getBoundingClientRect(); return b.width && b.right > 0 && b.left < STAGE_W; });
const label = (f) => (f.classList.contains('ptr-blank') ? 'blank' : f.dataset.page);
for (const rtl of [false, true]) for (const count of [9, 10]) {
  const name = `${count} pages, ${rtl ? 'rtl' : 'ltr'}`, last = 'p' + (count - 1), sign = rtl ? 1 : -1;
  // the last leaf, as it lies on the open book: its front, what it leaves, and the page across from it
  const [left, right] = count === 9 ? ['p7', 'paper'] : ['p7', 'p8'];
  test(`back cover on: ${name}: closes and opens as the cover does, and rests centred alone`, async () => {
    const r = mount({ rtl, spread: true, pages: count, at: 7, backCover: 'true' });
    assert.deepEqual(spreadPages(r).map(label), ['p7', count === 9 ? 'blank' : 'p8']);
    r.click('next');
    let t = r.turn();
    assert.ok(t, 'the back cover did not turn');
    assert.deepEqual([t.front, t.back, t.stay], [right, last, left]);
    assert.deepEqual(t.rotation.keyframes.map((k) => degrees(k) || 0), [0, sign * 180]);
    assert.equal(t.rotation.timing.duration, 620);
    assert.deepEqual(t.travel.keyframes.map(shift), [0, rtl ? -300 : 300], 'from open to closed, centred');
    checkShade(t, 0);
    assert.deepEqual(r.pages.filter((p) => p.style.visibility).map(label), [last]);
    await finish(r, 'closed');
    assert.equal(r.at(), count - 1);
    assert.deepEqual(spreadPages(r).map(label), [last], 'a neighbour shows beside the back cover');
    const box = r.pages[count - 1].querySelector('img').getBoundingClientRect();
    assert.deepEqual([box.left, box.right], [300, 900], 'not centred');
    r.click('prev');
    t = r.turn();
    assert.deepEqual([t.front, t.back, t.stay], [last, right, left]);
    assert.deepEqual(t.rotation.keyframes.map((k) => degrees(k) || 0), [0, -sign * 180]);
    assert.deepEqual(t.travel.keyframes.map(shift), [rtl ? -300 : 300, 0]);
    checkShade(t, 0);
    assert.equal(r.track.children.filter((f) => f.style.visibility).length, 2, 'both pages under the travelling book are hidden');
    await finish(r, 'opened');
    assert.equal(r.track.children.filter((f) => f.style.visibility).length, 0);
    assert.equal(r.at(), 7);
  });
  test(`back cover on: ${name}: every step there and back, and nothing but it stands alone`, async () => {
    const r = mount({ rtl, spread: true, pages: count, at: 0, backCover: 'true' });
    const stops = count === 9 ? [0, 1, 3, 5, 7, 8] : [0, 1, 3, 5, 7, 9];
    for (const to of stops.slice(1)) { r.click('next'); assert.equal(r.at(), to); await finish(r, 'to ' + to); }
    r.click('next'); assert.equal(r.at(), count - 1); assertClean(r, 'past the end');
    for (const to of stops.slice(0, -1).reverse()) { r.click('prev'); assert.equal(r.at(), to); await finish(r, 'back to ' + to); }
    // the blank sheet is not a page of the book
    assert.equal(r.track.children.length, count === 9 ? 10 : 9 + 1);
    assert.equal(r.track.children.filter((f) => f.classList.contains('ptr-blank')).length, count === 9 ? 1 : 0);
    assert.ok(r.track.children.filter((f) => f.classList.contains('ptr-blank')).every((f) => f.dataset.page === undefined));
  });
  test(`back cover off: ${name}: the last page is an ordinary one`, () => {
    for (const backCover of [undefined, 'false']) {
      const r = mount({ rtl, spread: true, mouse: true, pages: count, at: 7, backCover });
      assert.deepEqual(r.track.children, r.pages, 'something was added to the track');
      assert.deepEqual(spreadPages(r).map(label), ['p7', 'p8']);
      r.click('next');
      assert.equal(r.at(), count - 1);
      assert.equal(r.turn(), null, 'it turned');
      assert.equal(r.root.dataset.at, 'inside');
      if (count === 10) { r.click('prev'); assert.equal(r.at(), 7); assert.equal(r.turn(), null); }
    }
  });
}
test('back cover: with a mouse the whole stage opens the book again, from the lifted angle', async () => {
  for (const count of [9, 10]) for (const x of [100, 1100]) {
    const r = mount({ spread: true, mouse: true, pages: count, at: count - 1, backCover: 'true' });
    assert.equal(r.root.dataset.at, 'back');
    r.hover(x); assert.ok(r.peek(), `nothing lifted at ${x}`);
    r.clickAt(x);
    assert.equal(r.at(), 7);
    assert.deepEqual(r.turn().rotation.keyframes.map(degrees), [14, 180]);
    checkShade(r.turn(), 14);
    await finish(r);
  }
  // and the page before it lifts, blank or printed, on bare stage: nothing lies under the last leaf
  const r = mount({ spread: true, mouse: true, pages: 9, at: 7, backCover: 'true' });
  r.hover(1000); assert.ok(r.peek());
  assert.ok(r.peek().querySelector('.ptr-leaf-front').classList.contains('ptr-leaf-paper'));
});
test('back cover: the turn waits for the faces it shows; the blank sheet has nothing to wait for', async () => {
  for (const [count, late] of [[9, [8]], [10, [9]], [9, [7, 8]]]) {
    const r = mount({ spread: true, pages: count, at: 7, late, backCover: 'true' });
    r.click('next'); await tick(); assert.equal(r.at(), 7);
    for (const i of late) { r.arrive(i); await tick(); }
    assert.ok(r.turn(), `${count} pages`); assert.equal(r.at(), count - 1);
  }
});
test('back cover: one page at a time and scroll never show the blank sheet; tiny books hold', () => {
  const r = mount({ pages: 9, at: 7, backCover: 'true' });
  assert.equal(r.track.children.find((f) => f.classList.contains('ptr-blank')).getBoundingClientRect().width, 0);
  r.click('next'); assert.equal(r.at(), 8); assert.equal(degrees(r.turn().rotation.keyframes[1]), -90);
  const css = page.replace(/\s+/g, ' ');
  for (const rule of [
    '.ptr:not([data-spread="on"]) .ptr-page.ptr-blank { display: none; }',
    '.ptr[data-back-cover="true"][data-mode="paged"][data-spread="on"] .ptr-page:last-of-type { flex-basis: 100%; scroll-snap-align: center; justify-content: center; }',
    '.ptr[data-taps="pages"][data-at="back"] .ptr-tap-fwd { display: none; }',
    '.ptr[data-taps="pages"][data-at="back"] .ptr-tap-back { left: 0; right: 0; width: auto; }',
  ]) assert.ok(css.includes(rule), `missing: ${rule}`);
  for (const [count, stops] of [[1, []], [2, [1]], [3, [1, 2]], [4, [1, 3]]]) {
    const small = mount({ spread: true, pages: count, at: 0, backCover: 'true' });
    for (const to of stops) { small.click('next'); assert.equal(small.at(), to, `${count} pages`); }
    for (const to of [0, ...stops.slice(0, -1)].reverse()) { small.click('prev'); assert.equal(small.at(), to, `${count} pages, back`); }
  }
});
test('back cover: the book file says `back-cover: true`; only the last chapter\'s reader is told', () => {
  const file = (line) => ['---', 'pagetile-book: true', 'title: Harbour', ...line, '---', '', '# One', '', '## P', '![[pagetile/a.png]]', ''].join('\n');
  assert.equal(loadReaderBook(file(['back-cover: true'])).backCover, true);
  assert.equal(loadReaderBook(file(['back-cover: True '])).backCover, true);
  for (const line of [[], ['back-cover: false'], ['back-cover:'], ['back-cover: yes']]) assert.ok(!('backCover' in loadReaderBook(file(line))), String(line));
  assert.equal(serializeBook(parseBook(file(['back-cover: true']))), file(['back-cover: true']), 'not written back as it was');
  assert.ok(page.includes("data-back-cover={book.backCover && !nextChapter ? 'true' : undefined}"));
  assert.ok(page.includes('backCover: book.backCover'));
});

// ── 5. with a mouse, a click turns the page it lands on ───────────────────────────────────────
for (const rtl of [false, true]) for (const spread of [false, true]) {
  test(`mouse clicks: ${rtl ? 'rtl' : 'ltr'}, ${spread ? 'spread' : 'single'}: either side of the middle turns that way`, () => {
    const step = spread ? 2 : 1, [ahead, behind] = rtl ? [595, 605] : [605, 595];
    let r = mount({ rtl, spread, mouse: true }); r.clickAt(ahead);
    assert.equal(r.at(), 3 + step); assert.ok(r.turn());
    r = mount({ rtl, spread, mouse: true }); r.clickAt(behind);
    assert.equal(r.at(), 3 - step); assert.ok(r.turn());
    assert.ok(!r.immersive());
  });
}
test('mouse clicks: on the cover the whole stage opens the book', () => {
  for (const x of [5, 595, 605, 1195]) {
    const r = mount({ spread: true, mouse: true, at: 0 });
    assert.equal(r.root.dataset.at, 'cover');
    r.clickAt(x);
    assert.equal(r.at(), 1, `a click at ${x}`); assert.ok(!r.immersive());
  }
});
test('full screen: the bar button and f with a mouse; the middle zone only by touch', () => {
  const m = mount({ mouse: true });
  m.clickAt(600); assert.ok(!m.immersive(), 'a mouse click entered full screen');
  m.click('immersive'); assert.ok(m.immersive());
  m.key('f'); assert.ok(!m.immersive());
  const touch = mount();
  touch.clickAt(600, 'touch'); assert.ok(touch.immersive()); assert.equal(touch.at(), 3);
  touch.clickAt(1100, 'touch'); assert.equal(touch.at(), 4);
  touch.clickAt(100, 'touch'); assert.equal(touch.at(), 3);
  assert.equal(touch.root.dataset.taps, undefined);
});
test('mouse clicks: the CSS places the zones the way this file does', () => {
  const css = page.replace(/\s+/g, ' ');
  for (const rule of [
    '.ptr[data-taps="pages"] .ptr-tap-center { display: none; }',
    '.ptr[data-taps="pages"] .ptr-tap-back, .ptr[data-taps="pages"] .ptr-tap-fwd { width: 50%; cursor: pointer; }',
    '.ptr[data-taps="pages"][data-at="cover"] .ptr-tap-back { display: none; }',
    '.ptr[data-taps="pages"][data-at="cover"] .ptr-tap-fwd { left: 0; right: 0; width: auto; }',
    '.ptr:not([data-flow="on"]) .ptr-tap { pointer-events: none; }',
  ]) assert.ok(css.includes(rule), `missing: ${rule}`);
});

// ── 6. the page under the mouse lifts ─────────────────────────────────────────────────────────
const lift = (r) => r.animations.filter((a) => !a.cancelled).at(-1);
for (const rtl of [false, true]) {
  test(`hover: a turnable page lifts 14 degrees and lowers again: ${rtl ? 'rtl' : 'ltr'}`, async () => {
    const r = mount({ rtl, spread: true, mouse: true }), sign = rtl ? 1 : -1;
    r.hover(rtl ? 200 : 1000);
    assert.ok(r.peek(), 'nothing lifted');
    let a = lift(r);
    assert.deepEqual(a.keyframes.map(degrees).map((d) => d || 0), [0, sign * 14]);
    assert.equal(a.timing.duration, 240);
    r.hover(rtl ? 210 : 1010);
    assert.equal(lift(r), a, 'moving over the same page started the lift again');
    r.leave();
    a = lift(r);
    assert.deepEqual(a.keyframes.map(degrees).map((d) => d || 0), [sign * 14, 0]);
    assert.equal(a.timing.duration, 240);
    a.finish(); await tick();
    assert.equal(r.peek(), null, 'the lowered page was left on the stage');
    assert.equal(r.at(), 3, 'hovering moved the reader');
  });
}
test('hover: a click carries on from the lifted angle, shade included; then the next page lifts', async () => {
  const r = mount({ spread: true, mouse: true });
  r.hover(1000); r.clickAt(1000);
  let t = r.turn();
  assert.deepEqual(t.rotation.keyframes.map(degrees), [-14, -180]);
  checkShade(t, 14);
  assert.equal(r.peek(), null, 'the lifted copy stayed under the turning leaf');
  await finish(r, 'after a lifted click');
  r.advance(79); assert.equal(r.peek(), null);
  r.advance(1); assert.ok(r.peek(), 'the next page did not lift under a resting mouse');
  // caught half way up: 7 degrees
  lift(r).progress = .5; r.clickAt(1000);
  t = r.turn();
  assert.deepEqual(t.rotation.keyframes.map(degrees), [-7, -180]);
});
test('hover: a click on the other page does not start from this one\'s angle', () => {
  const r = mount({ spread: true, mouse: true });
  r.hover(1000); r.key('ArrowLeft');
  assert.deepEqual(r.turn().rotation.keyframes.map((k) => degrees(k) || 0), [0, 180]);
});
test('hover: the cover lifts from anywhere and opens from the lifted angle; single page too', () => {
  const c = mount({ spread: true, mouse: true, at: 0 });
  c.hover(100); assert.ok(c.peek()); c.clickAt(100);
  assert.deepEqual(c.turn().rotation.keyframes.map(degrees), [-14, -180]);
  checkShade(c.turn(), 14);
  const s = mount({ mouse: true });
  s.hover(1000); assert.ok(s.peek()); s.clickAt(1000);
  assert.deepEqual(s.turn().rotation.keyframes.map(degrees), [-14, -90]);
});
test('hover: nothing lifts by touch, in slide, with Reduce Motion, in scroll mode, or where nothing turns', () => {
  const none = (r, x, how, why) => { r.hover(x, how); assert.equal(r.peek(), null, why); };
  none(mount({ spread: true }), 1000, 'touch', 'touch');
  none(mount({ spread: true, mouse: true }), 1000, 'touch', 'a finger on a machine with a mouse');
  none(mount({ spread: true, mouse: true, turn: 'slide' }), 1000, 'mouse', 'slide');
  none(mount({ spread: true, mouse: true, reduced: true }), 1000, 'mouse', 'Reduce Motion');
  none(mount({ spread: true, mouse: true, at: 8 }), 1000, 'mouse', 'the last page');
  const scroll = mount({ spread: true, mouse: true }); scroll.click('mode'); scroll.flushFrames();
  none(scroll, 1000, 'mouse', 'scroll mode');
});

test('hover: the zones are measured at most once a frame, and again only after they may have moved', async () => {
  const r = mount({ spread: true, mouse: true });
  const reads = (fn) => { const before = r.zoneReads.count; fn(); return r.zoneReads.count - before; };
  assert.equal(reads(() => { for (let x = 700; x < 800; x++) r.move(x); }), 0, 'measured inside the event');
  assert.equal(reads(() => r.flushFrames()), 3, 'one frame: each of the three zones once');
  assert.ok(r.peek());
  assert.equal(r.track.style.cursor, 'pointer');
  assert.equal(reads(() => { for (let x = 800; x < 900; x++) r.hover(x); }), 0, 'measured again though nothing moved');
  for (const type of ['resize', 'scroll']) {
    r.windowEvent(type);
    assert.equal(reads(() => { r.hover(900); r.hover(901); }), 3, `after a ${type}`);
  }
  r.clickAt(1000);
  await finish(r);
  assert.equal(reads(() => { r.hover(1000); r.hover(1001); }), 3, 'after a turn ended');
});
test('hover: scrolling the track lets go of the lifted page; the next move lifts again', () => {
  const r = mount({ spread: true, mouse: true });
  r.hover(1000); assert.ok(r.peek());
  r.track.dispatch('scroll');
  assertClean(r, 'after a wheel');
  r.hover(1001); assert.ok(r.peek());
});
// The lifted copy is placed in pixels, measured when it lifts. Whatever moves the page under it must
// let go of it; the mouse has not left its half, so only the next move can lift the page again.
const liftBox = (r) => { const { top, width, height } = r.peek().querySelector('.ptr-leaf').style; return [top, width, height].join(' '); };
test('hover: full screen by key or button lets go of the lifted page; the next move lifts it in its new box', () => {
  const r = mount({ spread: true, mouse: true });
  r.hover(1000); assert.equal(liftBox(r), '0px 600px 900px');
  for (const [how, toggle, box] of [['f', () => r.key('f'), '45px 600px 900px'], ['Escape', () => r.key('Escape'), '0px 600px 900px'],
    ['the bar button', () => r.click('immersive'), '45px 600px 900px']]) {
    toggle();
    assertClean(r, `full screen toggled by ${how}`);
    r.hover(1001); assert.ok(r.peek(), `nothing lifted after ${how}`);
    assert.equal(liftBox(r), box, `after ${how}`);
  }
});
test('hover: a window resize with a stored spread choice lets go of the lifted page; the next move lifts it in its new box', () => {
  const r = mount({ spread: true, mouse: true });
  assert.equal(r.storage.get('ptr-spread:turn-test'), 'on', 'the spread choice is not a stored one');
  r.hover(1000); assert.equal(liftBox(r), '0px 600px 900px');
  r.resize(600);   // taller than the pointer's row (y 450): at 450 the pointer would sit on the stage's bottom edge, outside it
  assertClean(r, 'after a resize');
  r.hover(1001); assert.ok(r.peek(), 'nothing lifted after the resize');
  assert.equal(liftBox(r), '0px 400px 600px');
});
test('hover: when the mouse goes away the lifted page is let go, and nothing lifts until it is back', () => {
  const r = mount({ spread: true, mouse: true });
  r.hover(1000); assert.ok(r.peek());
  r.pointer(false);
  assert.equal(r.root.dataset.taps, undefined);
  assertClean(r, 'the fine pointer went away');
  r.hover(1001); assert.equal(r.peek(), null, 'a page lifted without a mouse');
  r.pointer(true);
  r.hover(1002); assert.ok(r.peek(), 'nothing lifted when the mouse came back');
});
test('hover: Reduce Motion switched on lets go of the lifted page, and nothing lifts after', () => {
  const r = mount({ spread: true, mouse: true });
  r.hover(1000); assert.ok(r.peek());
  r.reduce();
  assertClean(r, 'Reduce Motion switched on');
  r.hover(1001); assert.equal(r.peek(), null, 'a page lifted with Reduce Motion on');
});

// ── focus stays in the reader when a zone is hidden ───────────────────────────────────────────
// The zones are buttons for the keyboard: Enter on a focused one is a click ON it, which is what
// these tests send (a pointer never does that; see the top of this file).
test('focus: reaching the cover from "Previous page" moves focus to "Next page"; the keys still turn', () => {
  const r = mount({ spread: true, mouse: true, at: 3 });
  r.zone('back').focus(); r.zone('back').click();
  assert.equal(r.at(), 1); assert.equal(r.focused(), r.zone('back'), 'focus moved though the zone is still shown');
  r.zone('back').click();
  assert.equal(r.at(), 0); assert.equal(r.root.dataset.at, 'cover');
  assert.equal(r.focused(), r.zone('fwd'), 'focus was left on the hidden zone');
  assert.equal(r.root.hasAttribute('tabindex'), false);
  r.key('ArrowRight'); assert.equal(r.at(), 1);
  r.focused().click(); assert.equal(r.at(), 3);
});
test('focus: reaching a back cover from "Next page" moves focus to "Previous page"; the keys still turn', () => {
  const r = mount({ spread: true, mouse: true, backCover: 'true', pages: 6, at: 3 });
  r.zone('fwd').focus(); r.zone('fwd').click();
  assert.equal(r.at(), 5); assert.equal(r.root.dataset.at, 'back');
  assert.equal(r.focused(), r.zone('back'), 'focus was left on the hidden zone');
  r.key('ArrowLeft'); assert.equal(r.at(), 3);
});
test('focus: with no zone left (scroll view) the reader itself takes it, without becoming a tab stop', () => {
  const r = mount({ spread: true, mouse: true });
  r.zone('fwd').focus();
  r.key('v');
  // at once: the zones are hidden now, and the frame that lays the book out again has not come yet
  assert.equal(r.root.dataset.mode, 'scroll');
  assert.equal(r.focused(), r.root, 'focus was left on a hidden zone until the next frame');
  assert.equal(r.root.getAttribute('tabindex'), '-1');
  r.flushFrames();
  assert.equal(r.focused(), r.root, 'the frame after took focus away again');
  r.key('ArrowRight'); assert.equal(r.at(), 4);
  // focus somewhere else is nobody's to move
  const other = mount({ spread: true, mouse: true, at: 1 });
  other.key('ArrowLeft'); assert.equal(other.at(), 0);
  assert.equal(other.focused(), other.body);
});
// A book of a cover and a back cover: one step leads from one to the other, and the two zones swap. The
// zone that stays is still hidden when the step is taken, and a hidden zone refuses focus.
test('focus: two pages with a back cover: focus follows from cover to cover, both ways', () => {
  for (const rtl of [false, true]) {
    const r = mount({ rtl, spread: true, mouse: true, backCover: 'true', pages: 2, at: 1 }), dir = rtl ? 'rtl' : 'ltr';
    assert.equal(r.root.dataset.at, 'back');
    r.zone('fwd').focus(); assert.equal(r.focused(), r.body, 'the stand-in gave focus to a hidden zone');
    r.zone('back').focus(); assert.equal(r.focused(), r.zone('back'));
    r.zone('back').click();
    assert.equal(r.at(), 0); assert.equal(r.root.dataset.at, 'cover');
    assert.equal(r.focused(), r.zone('fwd'), `${dir}: back cover to cover: focus was left on the hidden zone`);
    r.focused().click();
    assert.equal(r.at(), 1); assert.equal(r.root.dataset.at, 'back');
    assert.equal(r.focused(), r.zone('back'), `${dir}: cover to back cover: focus was left on the hidden zone`);
    assert.equal(r.root.hasAttribute('tabindex'), false, 'the reader took focus though a zone was left');
  }
});
test('focus: the stand-in refuses what a browser refuses', () => {
  const r = mount({ spread: true, mouse: true, at: 0 });
  r.zone('center').focus(); assert.equal(r.focused(), r.body, 'a hidden zone (mouse: no middle zone)');
  r.zone('back').focus(); assert.equal(r.focused(), r.body, 'a hidden zone (cover: no "Previous page")');
  r.root.focus(); assert.equal(r.focused(), r.body, 'the reader without a tabindex');
  const prev = r.root.querySelector('[data-act="prev"]');
  assert.equal(prev.disabled, true); prev.focus(); assert.equal(r.focused(), r.body, 'a disabled button');
  r.zone('fwd').focus(); assert.equal(r.focused(), r.zone('fwd'));
  r.click('mode'); r.flushFrames();
  r.zone('fwd').focus(); assert.equal(r.focused(), r.root, 'a zone in scroll view');
});
test('focus: the page says the reader shows no ring when it only holds focus', () => {
  assert.ok(page.replace(/\s+/g, ' ').includes('.ptr[tabindex="-1"]:focus { outline: none; }'));
});

test('hover: the last move of a frame wins, and leaving within the frame lifts nothing', () => {
  const r = mount({ spread: true, mouse: true });
  r.move(200); r.move(1000); r.flushFrames(); r.clickAt(1000);
  assert.deepEqual(r.turn().rotation.keyframes.map(degrees), [-14, -180]);
  const gone = mount({ spread: true, mouse: true });
  gone.move(1000); gone.leave(); gone.flushFrames();
  assert.equal(gone.peek(), null);
});
test('hover: when the book opens under a resting mouse, the side it now rests on lifts', async () => {
  const r = mount({ spread: true, mouse: true, at: 0 });
  r.hover(100); r.clickAt(100);
  await finish(r);
  r.hover(101);                       // the same point is now the left page, which turns back
  r.clickAt(101);
  assert.equal(r.at(), 0);
  assert.deepEqual(r.turn().rotation.keyframes.map(degrees), [14, 180]);
});

// ── 7. no reader-side switch; the author's data-turn stands ───────────────────────────────────
test('the flip/slide button is gone and an old stored choice is not read; data-turn works', () => {
  assert.ok(!/data-act="turn"/.test(page), 'the reader page still has the button');
  const r = mount({ stored: { 'ptr-turn:turn-test': 'slide' } });
  assert.equal(r.root.dataset.turn, 'flip');
  r.click('turn'); assert.equal(r.root.dataset.turn, 'flip', 'something still listens for the button');
  r.click('next'); assert.ok(r.turn(), 'a stored "slide" still holds the reader');
  const author = mount({ turn: 'slide' });
  assert.equal(author.root.dataset.turn, 'slide');
  author.click('next'); assert.equal(author.turn(), null); assert.equal(author.at(), 4);
});

// ── 8. one page at a time turns to edge-on and ends there ─────────────────────────────────────
for (const { rtl, forward, name } of ways) {
  test(`single page: ${name}`, async () => {
    const r = mount({ rtl }), sign = rtl ? 1 : -1; r.click(forward ? 'next' : 'prev');
    const t = r.turn();
    assert.equal(r.animations.length, 2);
    assert.deepEqual(t.rotation.keyframes.map((k) => degrees(k) || 0), forward ? [0, sign * 90] : [sign * 90, 0]);
    assert.equal(t.rotation.timing.duration, 420);
    assert.equal(t.leaf.style.transformOrigin, rtl ? 'right center' : 'left center', 'the spine edge, whichever way it turns');
    assert.equal(t.back, null, 'there is no back to see');
    // forward: the page in view lifts off the next one. back: the earlier page comes down on this one
    assert.deepEqual([t.front, t.stay], forward ? ['p3', null] : ['p2', 'p3']);
    assert.deepEqual(t.frontShade.timing, t.rotation.timing);
    const [a, b] = t.frontShade.keyframes.map((k) => k.opacity);
    near(a, forward ? 0 : PEAK); near(b, forward ? PEAK : 0);
    assert.equal(r.at(), forward ? 4 : 2);
    await finish(r, name);
  });
}

// ── lifecycle ─────────────────────────────────────────────────────────────────────────────────
test('a second turn cancels all old effects; an old finish cannot remove the new layer', async () => {
  const r = mount(); r.click('next');
  const old = r.animations.slice(), layer = r.stage.querySelector('.ptr-turn');
  old[0].finish(); // queued completion races with the next turn
  r.click('next');
  assert.ok(old.every((a) => a.cancelled));
  assert.equal(layer.parentElement, null);
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 1);
  await tick();
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 1);
  assert.equal(r.at(), 5);
  await finish(r);
});

test('a second turn while the cover opens leaves no page hidden', async () => {
  const r = mount({ spread: true, at: 0 }); r.click('next'); r.click('next');
  assert.equal(r.at(), 3);
  assert.deepEqual(r.pages.filter((p) => p.style.visibility).length, 0);
  await finish(r);
});

test('pointer takeover and reduced motion remove the whole turn; reduced motion prevents new flips', () => {
  for (const options of [{}, { spread: true }, { spread: true, at: 0 }]) {
    const r = mount(options); r.click('next');
    r.track.dispatch('pointerdown', { clientX: 1, clientY: 1 });
    assertClean(r, 'pointer takeover');
    r.click('next'); r.reduce();
    assertClean(r, 'reduced motion');
    const count = r.animations.length; r.click('next');
    assert.equal(r.animations.length, count);
  }
  const reduced = mount({ reduced: true }); reduced.click('next');
  assert.equal(reduced.animations.length, 0);
  assert.equal(reduced.at(), 4);
});

test('reduced motion: a move the reader makes lands at once, and follows the setting while the page is open', () => {
  const last = (r) => r.pages.map((p) => p.lastScroll).filter(Boolean).at(-1);
  for (const options of [{}, { spread: true }]) {
    const where = JSON.stringify(options);
    const reduced = mount({ ...options, reduced: true });
    for (const p of reduced.pages) delete p.lastScroll;
    const from = reduced.at(); reduced.click('next');
    assert.notEqual(reduced.at(), from, `${where}: the reader did not move`);
    assert.equal(reduced.pages.filter((p) => p.lastScroll).length, 1, `${where}: one move, one scroll`);
    assert.equal(last(reduced).behavior, 'instant', `${where}: with Reduce Motion the track slid`);
    // the setting switched on after the page was opened: the next move is already instant
    const live = mount(options); live.reduce();
    for (const p of live.pages) delete p.lastScroll;
    live.click('next');
    assert.equal(last(live).behavior, 'instant', `${where}: Reduce Motion switched on while open was not honoured`);
  }
});

test('a thumbnail jump or layout change removes the stale leaf before moving the track', () => {
  const r = mount(); r.click('next');
  r.root.querySelectorAll('.ptr-thumb')[7].click();
  assertClean(r, 'thumbnail');
  assert.equal(r.at(), 7);
  r.click('prev');
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 1);
  r.click('spread'); r.flushFrames();
  assertClean(r, 'layout change');
});

// ── the text under a photobook page's picture turns with its page ─────────────────────────────
for (const spread of [false, true]) test(`photobook: each face carries its page's words, and a page without words brings none: ${spread ? 'spread' : 'one page'}`, () => {
  const r = mount({ spread, photobook: true, mouse: true, at: 3 });
  const Element = Object.getPrototypeOf(r.pages[0].querySelector('img').constructor);
  for (const i of [3, 4, 5]) { const w = new Element(); w.className = 'ptr-words'; w.dataset = { of: r.pages[i].dataset.page }; r.pages[i].append(w); }
  const drawn = () => r.stage.querySelector('.ptr-turn').querySelectorAll('.ptr-leaf-face').map((f) => {
    const w = f.querySelectorAll('.ptr-words');
    assert.ok(w.every((c) => c.getAttribute('aria-hidden') === 'true'), 'a copy is read twice');
    return [f.querySelector('img').src.slice(0, 2), w.map((c) => c.dataset.of)];
  });
  const all = spread ? [['p3', ['p3']], ['p4', ['p4']], ['p5', ['p5']]] : [['p3', ['p3']]];
  r.hover(1100);
  assert.deepEqual(drawn(), spread ? [['p6', []], ['p4', ['p4']], ['p5', ['p5']]] : [['p4', ['p4']], ['p3', ['p3']]], 'lifted');
  r.click('next');
  assert.deepEqual(drawn(), all, 'turning');
});
