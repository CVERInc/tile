// sitetile whitespace-run cost — a long run of whitespace must cost what its length costs, not its square.
//   run: node whitespace-run-cost.test.mjs
//
// 🩸 Why this file exists. Six places in the parse → serialize path re-walked a run of whitespace
// once for every character in it. One line holding 40,000 spaces made a single save take seconds;
// the same line holding 40,000 letters took milliseconds. Five were regexes whose leading or lazy
// part could start anywhere inside the run (`\s+$`, `\n+$`, `(.*?)\s*%%`, `(.*?)\s*→`, `\s*\[`); one
// was a loop that re-scanned an entry's blank lines on every line.
//
// Two rulers, because either alone can be satisfied by a wrong fix:
//   1. SAME ANSWER — each rewritten piece is compared against the regex it replaced, kept below as
//      the reference, over generated inputs where both verdicts occur. A fast parser that reads
//      headings differently is not a fix.
//   2. LINEAR COST — a 200,000-character run is timed against the same page carrying 200,000
//      letters. The clock is unavoidable here (a native regex exposes no step count), so the budget
//      is a ratio to that control with a floor, and the replaced versions miss it by 10× or more.
// Each ruler is shown to fire: the controls at the bottom put the old shapes back and must go red.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseSite, serializeSite, renderSiteToHtml, cellHeading, inlineHtml, safeHref, RE_TURN_HEAD, RE_BOLD_HEAD, RE_CALLOUT_HEAD } from './site-core.js';
import { readFileSync } from 'node:fs';
import { parseLocales, localeHomePath, alternateLocales, bareSlashes, withoutTrailingSlashes } from './locale.mjs';
import { isCurrent } from './astro/src/lib/appbar.mjs';

// blog.mjs imports the model layer as `@sitetile`, an Astro alias plain node cannot resolve
// (same shim as author-text-run-cost.test.mjs).
const HERE = dirname(fileURLToPath(import.meta.url));
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@sitetile') return { url: pathToFileURL(join(HERE, 'site-core.js')).href, shortCircuit: true };
    return next(spec, ctx);
  },
});
const { blogBase, categoryBase, tagBase, authorBase, toPath } = await import('./astro/src/lib/blog.mjs');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
}

const SAMPLES = Number(process.env.SITETILE_WS_SAMPLES || 20000);
let seed = 271828183;
const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const words = (alphabet, max) => { let s = ''; for (let n = Math.floor(rnd() * max); n > 0; n--) s += pick(alphabet); return s; };

const FM = '---\nsitetile-page: home\ntitle: T\n---\n\n';

// ── the regexes that were replaced, verbatim — the reference each rewrite must agree with ─────
const REF_TYPELINE = /^%%\s*sitetile:\s*(.*?)\s*%%\s*$/;
function refCellHeading(raw) {
  let s = String(raw || '').trim();
  let icon = '';
  const ic = /^:([a-z0-9-]+):\s+/.exec(s);
  if (ic) { icon = ic[1]; s = s.slice(ic[0].length).trim(); }
  let emoji = '';
  const em = /^(\p{Extended_Pictographic}️?)\s+/u.exec(s);
  if (em) { emoji = em[1]; s = s.slice(em[0].length).trim(); }
  let badge = '', badgeHref = '';
  const bm = /\s*\[([^\]]+)\]\s*$/.exec(s);
  if (bm) {
    const b = bm[1].trim();
    const bh = /^(.*?)\s*→\s*(\S+)\s*$/.exec(b);
    if (bh) { badge = bh[1].trim(); badgeHref = bh[2]; } else { badge = b; }
    s = s.slice(0, bm.index).trim();
  }
  const m = /^(.*?)\s*→\s*(\S+?)(?:\s+"([^"]*)")?\s*$/.exec(s);
  return m ? { icon, emoji, title: m[1].trim(), href: m[2], cta: m[3] || '', badge, badgeHref }
           : { icon, emoji, title: s, href: '', cta: '', badge, badgeHref };
}
const refBlock = (lines) => lines.join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
const refTail = (s) => s.replace(/\s+$/, '');
// …and the ones replaced on the render path (cellHeading's edge trim, the three quote heads).
const REF_NO_INK_TRIM = /^[\s­᠎​-‍⁠]+|[\s­᠎​-‍⁠]+$/gu;
const REF_TURN_HEAD = /^\*\*([^*\n]{1,24}?)\*\*(?:\s*[·:]\s*(.+?))?\s*$/;
const REF_BOLD_HEAD = /^\*\*[^*\n]+\*\*(?:\s*[·:]\s*.+?)?\s*$/;
const REF_CALLOUT_HEAD = /^\[!([A-Za-z][A-Za-z0-9-]*)\][+-]?(?:\s+(.*?))?\s*$/;

// Everything `\s` matches that a `split('\n')` line can still hold, plus look-alikes it does NOT
// match (U+200B, U+0085, U+180E) — the characters a hand-rolled "is this a space" gets wrong.
const WS = [' ', ' ', '  ', '\t', '\r', ' ', '　', '﻿', ' ', ' ', '\v', '\f', '​', '\u0085', '᠎'];

// ── ruler 1: same answer ───────────────────────────────────────────────────────────────────────
function headingSample() {
  const A = ['a', 'b', '→', '→', '"', '"', '[', ']', '[', ']', ':', 'x-y', '/p', '📖', ':book:', ...WS];
  const shaped = () => pick(['', ':ok: ', '📖 ', ' ']) + words(A, 4) + pick(['', ' →/x', '→', ' → /x "Go"', ' →/x  "G o" ', '→a→b "c"']) +
    pick(['', ' [Soon]', '[New →/n]', ' [a] [b]', ' [ → x ]', '[]', ' [x', 'x]']) + words(A, 3);
  return rnd() < 0.5 ? shaped() : words(A, 12);
}
function cellOf(raw) {
  const site = parseSite(FM + '## S\n%% sitetile: grid %%\n### k ' + raw + '\nbody\n');
  return site.sections[0].cells[0];
}
test('a cell heading splits exactly as the regexes it replaced did', () => {
  const seen = { href: 0, cta: 0, badge: 0, badgeHref: 0, plain: 0 };
  for (let n = 0; n < SAMPLES; n++) {
    const raw = headingSample();
    if (/[\n\r\u2028\u2029]/.test(raw)) continue;   // a heading is one line: `###` never captures these
    const want = refCellHeading('k ' + raw);
    const c = cellOf(raw);
    const got = { icon: c.icon, emoji: c.emoji, title: c.title, href: c.href, cta: c.cta, badge: c.badge, badgeHref: c.badgeHref };
    assert.deepEqual(got, want, JSON.stringify(raw));
    for (const k of ['href', 'cta', 'badge', 'badgeHref']) if (want[k]) seen[k]++;
    if (!want.href && !want.badge) seen.plain++;
  }
  // 🔴 A differential test over inputs that never split proves nothing. Every branch must occur.
  for (const [k, v] of Object.entries(seen)) assert.ok(v > SAMPLES / 200, 'the samples exercise "' + k + '" (' + v + ')');
});

test('a type line is recognized exactly as the regex it replaced did', () => {
  const A = ['%', '%%', '%% ', 'sitetile:', 'sitetile', 'grid', 'cols=3', 'a', ...WS];
  let yes = 0, no = 0;
  for (let n = 0; n < SAMPLES; n++) {
    const line = rnd() < 0.6
      ? '%%' + pick(['', ' ', '\t ', '　']) + pick(['sitetile:', 'sitetile:', 'sitetile', 'Sitetile:']) + words(WS, 2) + words(A, 5) + pick(['%%', ' %%', '%% ', '%', '', '%%%', '%% x'])
      : words(A, 9);
    if (/\n/.test(line)) continue;
    const m = REF_TYPELINE.exec(line);
    const s = parseSite(FM + '## S\n' + line + '\nbody\n').sections[0];
    assert.equal(s.hasTypeLine, !!m, JSON.stringify(line));
    if (m) {
      yes++;
      const st = /^(\S+)\s*([\s\S]*)$/.exec(m[1].trim());
      assert.equal(s.type + '|' + s.params, st ? st[1] + '|' + st[2].trim() : 'prose|', JSON.stringify(line));
    } else no++;
  }
  assert.ok(yes > SAMPLES / 10 && no > SAMPLES / 10, 'both verdicts occur (' + yes + ' yes, ' + no + ' no)');
});

test('a body keeps exactly the blank lines the regex kept, and the page tail is trimmed the same', () => {
  const A = ['x', '', '', ' ', '\t', 'y z', '\r', '　'];
  let trimmed = 0;
  for (let n = 0; n < SAMPLES; n++) {
    const lines = Array.from({ length: Math.floor(rnd() * 7) }, () => pick(A));
    const site = parseSite(FM + '## S\n%% sitetile: prose %%\n' + lines.join('\n'));
    assert.equal(site.sections[0].body, refBlock(lines), JSON.stringify(lines));
    if (refBlock(lines) !== lines.join('\n')) trimmed++;
    // The tail: whatever the body ends with, the page ends the way `\s+$` left it.
    const tail = words(WS.concat(['\n', '\n']), 4);
    const one = { title: '', meta: { 'sitetile-page': 'home' }, sections: [{ title: 'S', type: 'prose', params: '', hasTypeLine: false, body: 'b' + tail }] };
    assert.equal(serializeSite(one), refTail('---\nsitetile-page: home\n---\n\n## S\nb' + tail.replace(/\n{3,}/g, '\n\n')) + '\n', JSON.stringify(tail));
  }
  assert.ok(trimmed > SAMPLES / 10, 'the samples include bodies with blank edges (' + trimmed + ')');
});

test('a timeline entry title is taken only while the entry has no content — blank lines do not count', () => {
  const tl = (lines) => parseSite(FM + '## S\n%% sitetile: timeline %%\n' + lines.join('\n') + '\n').sections[0].entries;
  assert.deepEqual(tl(['### 2021', '', ' ', '#### Founded', 'In a garage.']), [{ year: '2021', title: 'Founded', body: ' \nIn a garage.' }]);
  assert.deepEqual(tl(['### 2021', 'x', '#### Not a title']), [{ year: '2021', title: '', body: 'x\n#### Not a title' }]);
  assert.deepEqual(tl(['### 2021', '```', '```', '#### After a fence']), [{ year: '2021', title: '', body: '```\n```\n#### After a fence' }]);
  assert.deepEqual(tl(['### 2021', '#### One', '#### Two']), [{ year: '2021', title: 'One', body: '#### Two' }]);
});

// The renderer's pieces. cellHeading's trim is read through cellHeading itself: a heading that is one
// linked image is found by trimming, so the same heading with its edges already trimmed by the old
// regex must be read the same way, with that trimmed text as its lead — the lead is the trimmed
// text, so a trim that took too much or too little shows there.
const NO_INK = ['­', '᠎', '​', '‌', '‍', '⁠'];
test("a cell heading that is one linked image is found exactly where the regex trim found it", () => {
  const A = [...WS, ...NO_INK, '⁡', ' ', 'x'];   // U+2061 prints nothing and is not in the class
  const CORE = ['[![a](/s.png)](/p)', '[![](/s.png)](/p)', '[ ![a](/s.png) ](/p)', '[![a](/s.png) x](/p)', '[![a](/s.png)](/p', 'x [![a](/s.png)](/p)'];
  let linked = 0, plain = 0;
  for (let n = 0; n < SAMPLES; n++) {
    const raw = words(A, 4) + pick(CORE) + words(A, 4);
    const ref = raw.replace(REF_NO_INK_TRIM, '');
    const got = cellHeading({ title: raw, body: 'B' }), want = cellHeading({ title: ref, body: 'B' });
    if (want.href) {
      linked++;
      assert.equal(want.lead, ref, 'already trimmed, nothing more comes off: ' + JSON.stringify(ref));
      assert.deepEqual([got.lead, got.href, got.label], [ref, want.href, want.label], JSON.stringify(raw));
    } else {
      plain++;
      assert.equal(got.href, '', JSON.stringify(raw));
    }
  }
  assert.ok(linked > SAMPLES / 20 && plain > SAMPLES / 20, 'both verdicts occur (' + linked + ' linked, ' + plain + ' not)');
});

test('a line ending in a hard break loses exactly the trailing characters the regex took', () => {
  const A = [...WS.filter((c) => c !== '\r'), 'y'];   // `\r` is a line end to the paragraph reader
  for (let n = 0; n < SAMPLES / 10; n++) {
    const line = 'x' + words(A, 5) + '  ';
    const html = renderSiteToHtml(parseSite(FM + '## S\n%% sitetile: prose %%\n' + line + '\nz\n'));
    assert.ok(html.includes(inlineHtml(refTail(line)) + '<br>'), JSON.stringify(line));
  }
});

test('a quote head line is read exactly as the lazy regexes read it', () => {
  const A = ['**', '*', 'A', 'b', ':', '·', '：', '[!', ']', 'note', '+', '-', '!', '[', 'x', ...WS, ' ', '\n'];
  const seen = { turn: 0, turnWords: 0, bold: 0, callout: 0, calloutTitle: 0, none: 0 };
  for (let n = 0; n < SAMPLES; n++) {
    const head = pick(['', '**' + words(['A', 'b', ' ', 'é', '中', ' '], 30) + '**', '[!' + pick(['note', 'Tip', 'x-1', '1x', '']) + ']' + pick(['', '+', '-'])]);
    // what the quote reader hands them: the first line, trimmed
    const t = (head + pick(['', ':', ' ·', ' ', '：']) + words(A, 8)).trim();
    const all = [[RE_TURN_HEAD, REF_TURN_HEAD], [RE_BOLD_HEAD, REF_BOLD_HEAD], [RE_CALLOUT_HEAD, REF_CALLOUT_HEAD]].map(([re, ref]) => {
      const got = re.exec(t), want = ref.exec(t);
      assert.deepEqual(got && [...got], want && [...want], re.source.slice(0, 12) + ' on ' + JSON.stringify(t));
      return want;
    });
    if (all[0]) { seen.turn++; if (all[0][2]) seen.turnWords++; }
    if (all[1]) seen.bold++;
    if (all[2]) { seen.callout++; if (all[2][2]) seen.calloutTitle++; }
    if (!all.some(Boolean)) seen.none++;
  }
  for (const [k, v] of Object.entries(seen)) assert.ok(v > SAMPLES / 200, 'the samples exercise "' + k + '" (' + v + ')');
});

// The same shape outside site-core: a `locales:` entry's padding, and the trailing-slash cuts on an
// author's paths (nav hrefs, the blog bases, a post URL, a page's path).
const REF_LOCALE_PADDING = /^[\s\p{Cf}\["']+|[\s\p{Cf}\]"']+$/gu;
const LOCALE_CODE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const localeEntry = (s) => { try { return parseLocales(s).join(','); } catch (e) { return 'refused ' + JSON.stringify(e.entry); } };
test('a locales entry loses exactly the padding the regex took', () => {
  // `\p{Cf}` reaches outside the BMP (U+E0001, U+1D173), and a lone surrogate is a code point of its own
  const A = ['en', 'zh-TW', 'x', '-', ' ', '\t', ' ', '"', "'", '[', ']', '​', '﻿', '\u{E0001}', '\u{1D173}', '\u{1F600}', '\uD834', '\uDC01', '\uDB40'];
  let cut = 0, kept = 0;
  for (let n = 0; n < SAMPLES; n++) {
    const raw = words(A, 4) + pick(['en', 'zh-TW', 'ja', '']) + words(A, 4);
    const s = raw.replace(REF_LOCALE_PADDING, '');
    const want = !s ? '' : LOCALE_CODE.test(s) ? s : 'refused ' + JSON.stringify(s);
    assert.equal(localeEntry(raw), want, JSON.stringify(raw));
    if (s !== raw) cut++; else kept++;
  }
  assert.ok(cut > SAMPLES / 10 && kept > SAMPLES / 20, 'both occur (' + cut + ' padded, ' + kept + ' not)');
});
test('a path loses exactly the slashes the regexes took', () => {
  const A = ['/', '/', 'a', 'b/', '?', '#', 'x?y/', '中'];
  const refTrailing = (s) => s.replace(/\/+$/, '');
  const refNorm = (p) => (refTrailing(String(p).replace(/[?#].*$/, '')) || '/');
  const refCurrent = (h, p) => !(!h || /^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('//')) && refNorm(h) === refNorm(p || '/');
  const refBare = (s) => s.replace(/^\/+|\/+$/g, '');
  for (let n = 0; n < SAMPLES; n++) {
    const p = words(A, 8), q = words(A, 8);
    assert.equal(isCurrent(p, q), refCurrent(p, q), JSON.stringify([p, q]));
    assert.equal(toPath(p), refBare(p) === '' ? undefined : refBare(p), JSON.stringify(p));
    for (const [fn, key, dflt] of [[categoryBase, 'blog-category-base', '/category'], [tagBase, 'blog-tag-base', '/tag'], [authorBase, 'blog-author-base', '/author']]) {
      assert.equal(fn({ [key]: p }), safeHref(refTrailing(p || dflt)) ?? dflt, key + ' ' + JSON.stringify(p));
    }
    const raw = p.trim();
    assert.equal(blogBase({ 'blog-path': p }), raw === '' || raw === '/' ? '' : safeHref(refTrailing(raw)) ?? '/devlog', JSON.stringify(p));
    // alternateLocales keeps the default locale exactly when its content set holds the page's bare path
    const bare = refBare(p) || 'home';
    assert.deepEqual(alternateLocales({ locales: ['en'], defaultLocale: 'en', subPath: p, contentRels: [bare] }), ['en'], JSON.stringify(p));
    assert.deepEqual(alternateLocales({ locales: ['en'], defaultLocale: 'en', subPath: p, contentRels: [bare + '/'] }), [], JSON.stringify(p));
    // the layout's own two cuts: the page's bare path, and the og:image card path
    assert.equal(bareSlashes(p), refBare(p), 'bareSlashes ' + JSON.stringify(p));
    assert.equal(withoutTrailingSlashes(p), refTrailing(p), 'withoutTrailingSlashes ' + JSON.stringify(p));
  }
});
// 🩸 SiteLayout.astro cut Astro.url.pathname with `.replace(/^\/+|\/+$/g, '')` (the page's bare path)
// and the og:image path with `.replace(/\/+$/, '')`, on every page it rendered. An .astro file cannot be
// timed here, so the two cuts are the helpers above, timed below; this holds the layout to calling them.
test('the layout cuts its paths with the timed helpers, not the regexes', () => {
  const layout = readFileSync(join(HERE, 'astro/src/layouts/SiteLayout.astro'), 'utf8');
  assert.ok(layout.includes("const rawPath = lingo.bareSlashes(String(Astro.url?.pathname || '/'));"), 'rawPath is lingo.bareSlashes');
  assert.ok(layout.includes("const clean = lingo.withoutTrailingSlashes(String(p || '/').split('?')[0].split('#')[0]);"), 'ogCardPath is lingo.withoutTrailingSlashes');
  for (const re of ["replace(/^\\/+|\\/+$/g", "replace(/\\/+$/, '')"]) {
    const lines = layout.split('\n').filter((l) => l.includes(re) && !l.includes('process.env.PLATFORM_ORIGIN'));
    assert.deepEqual(lines, [], 'no author path is cut with ' + re);
  }
});

// ── ruler 2: linear cost ───────────────────────────────────────────────────────────────────────
const N = 200000;
// The floor under the budget. A loaded machine reads under 100 ms on the heaviest linear shape; the
// quadratic versions read tens of seconds. 2,000 sits far from both.
const FLOOR_MS = 2000;
const spent = (fn) => { const t = performance.now(); fn(); return performance.now() - t; };
// Best of two: a busy machine can only make a run slower, never faster, so the smaller reading is
// the closer one. The second run is skipped when the first already fits — or misses by so much
// (4×) that no amount of load explains it, so a red run does not cost twice.
function within(make, run, n) {
  const control = Math.min(spent(() => run(make('x'.repeat(n), n))), spent(() => run(make('x'.repeat(n), n))));
  const budget = Math.max(FLOOR_MS, control * 20);
  const subject = make(null, n);
  let ms = spent(() => run(subject));
  if (ms > budget && ms < budget * 4) ms = Math.min(ms, spent(() => run(subject)));
  return { ms, budget };
}
const roundTrip = (md) => serializeSite(parseSite(md));
const render = (md) => renderSiteToHtml(parseSite(md));
const grid = (list) => FM + '## Cards\n%% sitetile: grid %%\n### Card\n' + list + '\n';
// A cell heading of each type that has cells: grid, gallery and carousel all reach cellHeading.
const cells = (type, heading) => FM + '## Cards\n%% sitetile: ' + type + ' %%\n### ' + heading + '\nbody\n';
const HEADING_SHAPES = {
  'spaces inside a cell heading': (type) => (f) => cells(type, 'Ca' + (f || ' '.repeat(N)) + 'rd'),
  'spaces inside a cell heading before a badge': (type) => (f) => cells(type, 'Ca' + (f || ' '.repeat(N)) + 'rd →/x "Go" [Soon →/s]'),
};
const CELL_TYPES = ['grid', 'gallery', 'carousel'];
// 🔴 The unclosed type line was worse than quadratic under the old regex (three parts competing for
// one run): at 200,000 it would not finish, and a test that hangs is not a red line. So that one
// shape runs at 4,000 — tens of seconds under the old regex, under a millisecond now.
const UNCLOSED_N = 4000;
const SHAPES = {
  'spaces inside a body line': (f) => grid('- x' + (f || ' '.repeat(N)) + 'y'),
  'full-width spaces inside a body line': (f) => grid('- x' + (f || '　'.repeat(N)) + 'y'),
  'tabs at the end of a body line': (f) => grid('- x' + (f || '\t'.repeat(N)) + '\n- y'),
  'blank lines inside a body': (f) => grid('- x' + (f || '\n'.repeat(N)) + '- y'),
  'spaces inside a cell heading': HEADING_SHAPES['spaces inside a cell heading']('grid'),
  'spaces inside a cell heading before a badge': HEADING_SHAPES['spaces inside a cell heading before a badge']('grid'),
  'spaces inside a type line': (f) => FM + '## Cards\n%% sitetile: grid' + (f || ' '.repeat(N)) + 'cols=2 %%\n### Card\nbody\n',
  'spaces after an unclosed type line': (f, n) => FM + '## Cards\n%% sitetile:' + (f || ' '.repeat(n)) + 'grid\n### Card\nbody\n',
  'blank lines after a timeline entry': (f) => FM + '## Story\n%% sitetile: timeline %%\n### 2021' + (f || '\n'.repeat(N)) + '#### Founded\nIn a garage.\n',
};
for (const [name, make] of Object.entries(SHAPES)) {
  const n = name === 'spaces after an unclosed type line' ? UNCLOSED_N : N;
  const count = n.toLocaleString('en-US');
  test(count + ' ' + name + ' cost no more than ' + count + ' letters would', () => {
    const { ms, budget } = within(make, roundTrip, n);
    assert.ok(ms <= budget, ms.toFixed(0) + ' ms against a budget of ' + budget.toFixed(0) + ' ms');
  });
}
// 🩸 The same run, rendered. Every shape above was timed through parse → serialize only, and the
// renderer is a second walk over the same author text: cellHeading trimmed a heading's edges with
// `^[\s…]+|[\s…]+$`, whose `$` branch starts again at every space of an interior run — the `\s+$`
// shape removed from the parser, back on the render path. 'spaces inside a cell heading' was in
// the list above and stayed green, because the list never rendered: 50,000 spaces took over two
// seconds to render, 200,000 over thirty, and nothing here measured it. So each shape is rendered too, and the heading shapes as
// each type whose cells reach cellHeading.
for (const [name, make] of Object.entries(SHAPES)) {
  if (HEADING_SHAPES[name]) continue;   // rendered once per cell type, below
  const n = name === 'spaces after an unclosed type line' ? UNCLOSED_N : N;
  const count = n.toLocaleString('en-US');
  test(count + ' ' + name + ' render for no more than ' + count + ' letters would', () => {
    const { ms, budget } = within(make, render, n);
    assert.ok(ms <= budget, ms.toFixed(0) + ' ms against a budget of ' + budget.toFixed(0) + ' ms');
  });
}
for (const [name, shape] of Object.entries(HEADING_SHAPES)) {
  for (const type of CELL_TYPES) {
    const count = N.toLocaleString('en-US');
    test(count + ' ' + name + ' render in a ' + type + ' for no more than ' + count + ' letters would', () => {
      const { ms, budget } = within(shape(type), render, N);
      assert.ok(ms <= budget, ms.toFixed(0) + ' ms against a budget of ' + budget.toFixed(0) + ' ms');
    });
  }
}
// Text only the renderer reads this way: a line before a hard break (two trailing spaces) had its
// tail cut with `\s+$`, and a quote's first line was tried as a callout tag, a dialogue turn and a
// bold head with lazy patterns ending `\s*$` — each re-walked a run inside the line once per space.
const prose = (body) => FM + '## S\n%% sitetile: prose %%\n' + body + '\n';
const RENDER_SHAPES = {
  'spaces inside a line before a hard break': (f) => prose('x' + (f || ' '.repeat(N)) + 'y  \nz'),
  'spaces inside a callout title': (f) => prose('> [!note] x' + (f || ' '.repeat(N)) + 'y\n> body'),
  'spaces inside a dialogue turn head': (f) => prose('> **A**: x' + (f || ' '.repeat(N)) + 'y\n> speech'),
};
for (const [name, make] of Object.entries(RENDER_SHAPES)) {
  const count = N.toLocaleString('en-US');
  test(count + ' ' + name + ' render for no more than ' + count + ' letters would', () => {
    const { ms, budget } = within(make, render, N);
    assert.ok(ms <= budget, ms.toFixed(0) + ' ms against a budget of ' + budget.toFixed(0) + ' ms');
  });
}
// …and read by the layout on every page: the `locales:` entries, the nav hrefs, the blog bases.
const swallow = (fn) => (x) => { try { fn(x); } catch { /* a refused entry is a verdict, not a cost */ } };
const PATH_SHAPES = {
  'spaces inside a locales entry': [(f) => 'e' + (f || ' '.repeat(N)) + 'n', swallow(parseLocales)],
  'quotes inside a locales entry': [(f) => 'e' + (f || '"'.repeat(N)) + 'n', swallow(parseLocales)],
  'slashes inside a nav href': [(f) => '/a' + (f || '/'.repeat(N)) + 'b', (h) => isCurrent(h, '/a')],
  'slashes inside a blog base': [(f) => '/a' + (f || '/'.repeat(N)) + 'b', (b) => { blogBase({ 'blog-path': b }); categoryBase({ 'blog-category-base': b }); tagBase({ 'blog-tag-base': b }); authorBase({ 'blog-author-base': b }); }],
  'slashes inside a post URL': [(f) => '/a' + (f || '/'.repeat(N)) + 'b', toPath],
  "slashes inside the layout's page path": [(f) => '/a' + (f || '/'.repeat(N)) + 'b', bareSlashes],
  "slashes inside the layout's og card path": [(f) => '/a' + (f || '/'.repeat(N)) + 'b', withoutTrailingSlashes],
  "slashes inside a page's path": [(f) => '/a' + (f || '/'.repeat(N)) + 'b', (p) => { alternateLocales({ locales: ['en'], defaultLocale: 'en', subPath: p }); localeHomePath({ locales: ['en', 'ja'], pathname: p }); }],
};
for (const [name, [make, run]] of Object.entries(PATH_SHAPES)) {
  const count = N.toLocaleString('en-US');
  test(count + ' ' + name + ' cost no more than ' + count + ' letters would', () => {
    const { ms, budget } = within(make, run, N);
    assert.ok(ms <= budget, ms.toFixed(0) + ' ms against a budget of ' + budget.toFixed(0) + ' ms');
  });
}

// ── controls: both rulers fire ─────────────────────────────────────────────────────────────────
test('control: the cost ruler goes red on the quadratic shape it was written for', () => {
  // The old tail trim, on an eighth of the size so this control itself stays quick. Quadratic cost
  // at an eighth of the size is a sixty-fourth of the reading, so that is what it is held to.
  const n = N / 8;
  const md = grid('- x' + ' '.repeat(n) + 'y');
  const control = spent(() => roundTrip(grid('- x' + 'x'.repeat(n) + 'y')));
  const ms = spent(() => refTail(roundTrip(md).slice(0, -1)));
  assert.ok(ms > Math.max(FLOOR_MS, control * 20) / 64, 'the replaced regex is over budget even at N/8, scaled (' + ms.toFixed(0) + ' ms)');
});
test('control: the same-answer ruler goes red on a near-miss rewrite', () => {
  // Three plausible wrong rewrites — each must disagree with the reference on SOME generated input.
  const asciiTail = (s) => s.replace(/[ \t\r\n]+$/, '');
  const firstArrow = (s) => { const i = s.indexOf('→'); return i === -1 ? '' : s.slice(i + 1).trim(); };
  const lastBracket = (s) => { const i = s.lastIndexOf('['); return i === -1 || !s.endsWith(']') ? '' : s.slice(i + 1, -1).trim(); };
  let tail = 0, href = 0, badge = 0;
  for (let n = 0; n < SAMPLES; n++) {
    const t = 'b' + words(WS, 4);
    if (asciiTail(t) !== refTail(t)) tail++;
    const raw = 'k ' + headingSample();
    const want = refCellHeading(raw);
    if (firstArrow(raw) !== want.href) href++;
    if (lastBracket(raw.trim()) !== (want.badgeHref ? '' : want.badge) && !want.badgeHref) badge++;
  }
  assert.ok(tail > 0 && href > 0 && badge > 0, 'each near-miss is caught (' + [tail, href, badge] + ')');
});
test('control: the render-path same-answer rulers go red on near-miss rewrites', () => {
  // `.trim()` misses the class's zero-width characters; `(.*)` for `(\S.*)` lets a bare `**A**:` be
  // a turn; `\s*` for `\s+` lets `[!note]x` be a callout. Each must disagree somewhere.
  const nearTrim = (s) => s.trim();
  const nearTurn = /^\*\*([^*\n]{1,24}?)\*\*(?:\s*[·:]\s*(.*))?$/;
  const nearCallout = /^\[!([A-Za-z][A-Za-z0-9-]*)\][+-]?(?:\s*(\S.*))?$/;
  const A = [...WS, ...NO_INK, 'x', ':', '**', 'A', '[!note]', ' '];
  let trim = 0, turn = 0, callout = 0;
  for (let n = 0; n < SAMPLES; n++) {
    const s = words(A, 6);
    if (nearTrim(s) !== s.replace(REF_NO_INK_TRIM, '')) trim++;
    const t = (pick(['**A**', '**A**:', '[!note]']) + words(A, 3)).trim();
    if (String(nearTurn.exec(t)) !== String(REF_TURN_HEAD.exec(t))) turn++;
    if (String(nearCallout.exec(t)) !== String(REF_CALLOUT_HEAD.exec(t))) callout++;
  }
  assert.ok(trim > 0 && turn > 0 && callout > 0, 'each near-miss is caught (' + [trim, turn, callout] + ')');
});

console.log('\nsitetile whitespace-run cost: ' + passed + ' passed' + (process.exitCode ? ', SOME FAILED' : ', all green'));
