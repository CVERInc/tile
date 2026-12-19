// Run the fixed reader's real controller against a small DOM stand-in. This checks animation
// generation and lifecycle, not browser compositing; fixtures/pagetile-turn.html is the visual check.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { defaultKind } from '../packages/pagetile/book-core.js';

const reader = readFileSync(new URL('../packages/sitetile/astro/src/packages/pagetile-reader/reader.js', import.meta.url), 'utf8');

function mount({ rtl = false, spread = false, reduced = false } = {}) {
  const animations = [], frames = [], listeners = new Map();
  class Element {
    constructor() { this.children = []; this.dataset = {}; this.style = {}; this.className = ''; this.listeners = new Map(); }
    append(...children) { for (const c of children) { this.children.push(c); c.parentElement = this; } }
    remove() { this.parentElement.children = this.parentElement.children.filter((c) => c !== this); this.parentElement = null; }
    matches(sel) {
      if (sel === 'img') return this instanceof Image;
      if (sel.startsWith('.')) {
        const [cls, kind] = sel.slice(1).split('[');
        return this.className.split(' ').includes(cls) && (!kind || this.dataset.kind === 'flow');
      }
      const act = /^\[data-act="(.*)"\]$/.exec(sel);
      return !!act && this.dataset.act === act[1];
    }
    querySelectorAll(sel) { return this.children.flatMap((c) => [...(c.matches(sel) ? [c] : []), ...c.querySelectorAll(sel)]); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    addEventListener(type, fn) { const list = this.listeners.get(type) || []; list.push(fn); this.listeners.set(type, list); }
    dispatch(type, data = {}) { for (const fn of this.listeners.get(type) || []) fn(data); }
    click() { this.dispatch('click'); }
    setAttribute() {}
    scrollTo() {}
    scrollIntoView(options) { this.lastScroll = options; }
    getBoundingClientRect() { return this.box || { left: 0, top: 0, width: 600, height: 900 }; }
    animate(keyframes, timing) {
      let finish, reject;
      const finished = new Promise((resolve, rej) => { finish = resolve; reject = rej; });
      // Real WAAPI rejects cancelled finished promises. Observe the shade promises in the harness
      // so cancellation does not create test-runner unhandled rejections.
      finished.catch(() => {});
      const a = { target: this, keyframes, timing, finished, finish, cancelled: false,
        cancel() { this.cancelled = true; reject(new Error('cancelled')); } };
      animations.push(a);
      return a;
    }
  }
  class Image extends Element {
    constructor() { super(); this.complete = true; this.naturalWidth = 600; this.naturalHeight = 900; this.src = 'page.svg'; }
    decode() { return Promise.resolve(); }
  }
  const el = (cls, data = {}) => { const e = new Element(); e.className = cls; e.dataset = data; return e; };
  const root = el('ptr', { book: 'turn-test', chapter: 'chapter', direction: rtl ? 'rtl' : 'ltr' });
  const stage = el('ptr-stage'), track = el('ptr-track');
  root.append(stage); stage.append(track);
  const pages = Array.from({ length: 9 }, (_, i) => {
    const page = el('ptr-page', { page: 'p' + i });
    const im = new Image(); im.src = 'p' + i + '.svg';
    im.box = { left: spread ? ((i % 2 === 0) !== rtl ? 600 : 0) : 0, top: 0, width: 600, height: 900 };
    page.append(im); track.append(page); return page;
  });
  for (const act of ['next', 'prev', 'mode', 'spread', 'turn']) root.append(el('', { act }));
  for (let i = 0; i < pages.length; i++) root.append(el('ptr-thumb'));
  const media = { matches: reduced, addEventListener(type, fn) { listeners.set(type, fn); } };
  const storage = new Map([['ptr-spread:turn-test', spread ? 'on' : 'off']]);
  const document = { querySelector: () => root, createElement: () => new Element(), addEventListener() {} };
  const context = { document, Element, Image, defaultKind,
    window: { innerWidth: 1200, matchMedia: () => media, addEventListener() {} },
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    location: { hash: '#p3' }, history: { replaceState() {} },
    setTimeout() {}, clearTimeout() {}, requestAnimationFrame: (fn) => frames.push(fn),
    IntersectionObserver: class { observe() {} disconnect() {} },
  };
  // Only strip the static import; execute the entire controller and supply its real dependency.
  vm.runInNewContext(reader.replace(/^import .*defaultKind.*;$/m, ''), context, { filename: 'reader.js' });
  while (frames.length) frames.shift()();
  return { root, stage, track, animations, pages, storage,
    click: (act) => root.querySelector(`[data-act="${act}"]`).click(),
    flushFrames() { while (frames.length) frames.shift()(); },
    reduce() { media.matches = true; listeners.get('change')(); },
  };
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
  const i = frames.findIndex((k, i) => i > 0 && k.offset >= t);
  const a = frames[i - 1], b = frames[i];
  return a.opacity + (b.opacity - a.opacity) * (t - a.offset) / (b.offset - a.offset);
}
const near = (a, b, delta = 1e-8) => assert.ok(Math.abs(a - b) < delta, `${a} != ${b}`);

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

for (const rtl of [false, true]) for (const spread of [false, true]) for (const forward of [false, true]) {
  test(`continuous shade: ${rtl ? 'rtl' : 'ltr'}, ${spread ? 'spread' : 'single'}, ${forward ? 'next' : 'prev'}`, () => {
    const r = mount({ rtl, spread }); r.click(forward ? 'next' : 'prev');
    assert.equal(r.animations.length, 3);
    const [rotation, front, back] = r.animations;
    assert.match(rotation.keyframes[1].transform, new RegExp(`rotateY\\(${forward !== rtl ? '-180' : '180'}deg\\)`));
    assert.equal(rotation.timing.duration, 620);
    for (const a of [front, back]) {
      assert.deepEqual(a.timing, rotation.timing, 'same duration, easing, fill, and no delay');
      assert.ok(['both', 'forwards'].includes(a.timing.fill));
    }
    const flip = curve(rotation.timing.easing).time(.5) * rotation.timing.duration;
    near(opacityAt(front, 0), 0); near(opacityAt(back, 620), 0);
    near(opacityAt(front, -1), 0); near(opacityAt(back, -1), .45);
    near(opacityAt(front, 621), .45); near(opacityAt(back, 621), 0);
    near(opacityAt(front, flip), .45); near(opacityAt(back, flip), .45);
    // Both one-sided limits at the face switch agree, and the old delayed start has no jump.
    near(opacityAt(front, flip - 1e-6), opacityAt(back, flip + 1e-6));
    near(opacityAt(back, 310 - 1e-6), opacityAt(back, 310 + 1e-6));
    for (let ms = .1; ms < 620; ms += .25) {
      const visible = opacityAt(ms < flip ? front : back, ms);
      assert.ok(visible > 0 && visible <= .45, `shade missing or too dark at ${ms} ms`);
    }
  });
}

test('a second turn cancels all old effects; an old finish cannot remove the new layer', async () => {
  const r = mount(); r.click('next');
  const old = r.animations.slice(), layer = r.stage.querySelector('.ptr-turn');
  old[0].finish(); // queued completion races with the next turn
  r.click('next');
  assert.ok(old.every((a) => a.cancelled));
  assert.equal(layer.parentElement, null);
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 1);
  await Promise.resolve();
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 1);
  assert.equal(JSON.parse(r.storage.get('ptr-pos:turn-test')).page, 'p5');
  r.animations[3].finish(); await Promise.resolve();
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 0);
  assert.ok(r.animations.every((a) => a.cancelled));
});

test('pointer takeover and reduced motion remove the whole turn; reduced motion prevents new flips', () => {
  const r = mount(); r.click('next');
  r.track.dispatch('pointerdown', { clientX: 1, clientY: 1 });
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 0);
  assert.ok(r.animations.every((a) => a.cancelled));
  r.click('next'); r.reduce();
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 0);
  assert.ok(r.animations.every((a) => a.cancelled));
  const count = r.animations.length; r.click('next');
  assert.equal(r.animations.length, count);
  const reduced = mount({ reduced: true }); reduced.click('next');
  assert.equal(reduced.animations.length, 0);
  assert.equal(JSON.parse(reduced.storage.get('ptr-pos:turn-test')).page, 'p4');
});

test('a thumbnail jump or layout change removes the stale leaf before moving the track', () => {
  const r = mount(); r.click('next');
  r.root.querySelectorAll('.ptr-thumb')[7].click();
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 0);
  assert.ok(r.animations.every((a) => a.cancelled));
  assert.equal(JSON.parse(r.storage.get('ptr-pos:turn-test')).page, 'p7');
  r.click('prev');
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 1);
  r.click('spread'); r.flushFrames();
  assert.equal(r.stage.querySelectorAll('.ptr-turn').length, 0);
  assert.ok(r.animations.every((a) => a.cancelled));
});
