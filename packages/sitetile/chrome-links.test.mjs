// chrome-links.mjs — the one reader (and writer) of the link-bearing `_site.md` chrome keys.
//
// Three things are asserted here, all without a build:
//
//   1. PARITY. Every chrome value this repo holds — the frontmatter of every tracked .md file, every
//      `key: value` line in a tracked test or fixture source, a hand-written edge corpus, and a seeded
//      fuzz over each grammar's own alphabet — is read by the renderer's OLD inline readers (frozen
//      verbatim below, from SiteLayout.astro / PostView.astro as they stood before they were
//      replaced by imports of chrome-links.mjs) and by the module, and the two must agree on every
//      field. (tile-lab#69 changed where a `Label=href` item splits; see LEGACY / ORACLE below.)
//      🔴 The frozen copies are temporary: they are the oracle for the move, and can go once
//      nobody needs to see that the move changed nothing. Two entries are NOT frozen copies but the
//      live second readers chrome-links.mjs's header names — site-core.js's parseSidebarNav and
//      lib/announce.mjs's `announce-href` — and those stay as a standing pin.
//   2. SPANS. Every link parseChromeLinks reports names the exact characters of its href in the raw
//      value, and every href the old reader took from the value is reported, in order.
//   3. THE ROUND-TRIP LAW. withHref(key, v, link, link.href) === v for every link of every value, and
//      a hostile new href lands as exactly one link whose decoded target is the one asked for, with
//      every other part of the parse unchanged — or withHref refuses.
//
// The render half of the law (the HTML differs only in that link's target) needs the renderer's
// dependencies and lives in chrome-links-render.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { splitFrontmatter, parseSidebarNav } from './site-core.js';
import { announceModel } from './astro/src/lib/announce.mjs';
import {
  CHROME_LINK_KEYS, parseChromeLinks, withHref,
  navMenuOf, footerLinksOf, footerColsOf, labelHrefListOf, socialLinksOf, headerCtaOf, headerActionsOf, postCtaOf,
  sidebarNavOf, hrefValueOf, parseNavPart, parseNavIndented, parseNavFlat,
} from './chrome-links.mjs';
// Through the namespace, so a module without them fails the tests that use them, not the import.
import * as chromeLinks from './chrome-links.mjs';
import * as labelEq from './label-eq.mjs';
const { encodeTarget, urlFragileChars, compareLabelEq } = chromeLinks;

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));

// ── the OLD readers, frozen verbatim ─────────────────────────────────────────────────────────────
// Each takes the raw meta value (as `meta[key]` holds it) and returns what the layout consumed.
//
// tile-lab#69 changed ONE thing in them: where a `Label=href` item splits. The frozen copies took
// the LAST `=` (a greedy `(.*\S)`), which cut every query string in two; the module now splits by
// label-eq.mjs's rule. So the frozen readers are a factory over the two splitters (anything with a
// [Symbol.match], so the frozen `part.match(EQ_HREF)` lines stay as they were), built twice:
//   LEGACY — the regexes as they were, verbatim. The compat table below holds the module to it over
//            the touched keys' documented examples and fixtures: what parsed before parses the same.
//   ORACLE — the new rule, spelled independently (the legacy regex first, then a regex over every
//            candidate `=`, instead of the module's one pass over the item's words), so the
//            parity, span and fuzz tests compare the module with it.
const LEGACY_EQ_HREF = /^(.*\S)\s*=\s*(\S+)$/;
const LEGACY_EQ_SPEC = /^(.*\S)\s*=\s*(\S.*)$/;
// Every `=` whose label (what is before it, trailing whitespace aside) is non-blank and on one line.
const HEAD_OK = /^[^\n\r\u2028\u2029]*\S\s*$/;
const candidates = (s) => [...s.matchAll(/=/g)].map((m) => m.index).filter((i) => HEAD_OK.test(s.slice(0, i)))
  .map((i) => { const href = s.slice(i + 1).replace(/^\s+/, ''); return { i, label: s.slice(0, i), href, hrefAt: s.length - href.length }; });
// A link target by the rule: one whitespace-free run with one of the eight leads.
const R3_TARGET = /^(?:https?:\/\/|mailto:|tel:|[/#?])\S*$/i;
// The rule: the last `=` (the legacy match) when what follows it is a link target; otherwise the
// first `=` followed by one; otherwise the last `=`.
const R3_EQ_HREF = { [Symbol.match](s) {
  const last = s.match(LEGACY_EQ_HREF);
  if (!last || R3_TARGET.test(last[2])) return last;
  const c = candidates(s).find((x) => R3_TARGET.test(x.href));
  return c ? [s, c.label, c.href] : last;
} };
// header-actions, the same rule: "what follows" is a one-line spec, its link target the third word.
const specTarget = (spec) => (/^\S.*$/.test(spec) ? spec.trim().split(/\s+/)[2] || '' : '');
const R3_EQ_SPEC = { [Symbol.match](s) {
  const last = s.match(LEGACY_EQ_SPEC);
  if (!last || R3_TARGET.test(specTarget(last[2]))) return last;
  const c = candidates(s).find((x) => R3_TARGET.test(specTarget(x.href)));
  return c ? [s, c.label, c.href] : last;
} };
const frozenReaders = (EQ_HREF, EQ_SPEC, sidebarNav, iconWords) => {
  const parseNavPart = (part) => { const m = part.match(/^(.*\S)\s+(\S+)$/); return m ? { label: m[1], href: m[2] } : { label: part, href: '#' }; };
  const parseNavIndented = (text) => {
    const root = { children: [] };
    const stack = [{ node: root, indent: -1 }];
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      const indent = (raw.match(/^[ \t]*/)[0] || '').replace(/\t/g, '  ').length;
      const item = { ...parseNavPart(raw.replace(/^[ \t]*-?[ \t]*/, '').trim()), children: [] };
      while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop();
      stack[stack.length - 1].node.children.push(item);
      stack.push({ node: item, indent });
    }
    return root.children;
  };
  const parseNavFlat = (text) => text.split('|').map((s) => s.trim()).filter(Boolean)
    .map((part) => ({ ...parseNavPart(part), children: [] }));
  const list = (v) => String(v || '').split(';').map((s) => s.trim()).filter(Boolean)
    .map((part) => { const m = part.match(EQ_HREF); return m ? { label: m[1].trim(), href: m[2].trim() } : null; })
    .filter(Boolean);
  // SiteLayout's parseHeaderAction, minus the two layout-only lookups (icon SVG, element ids) that
  // are computed from fields compared here.
  // The icon rows also take `icon=` / `iconhost=` words after an address (a later addition). Spelled
  // here as one regex applied until it stops matching, instead of the module's walk over the words.
  const ICON_WORD = /^([^]*\S)\s+(icon|iconhost)=(\S+)$/i;
  const social = (v) => String(v || '').split(';').map((s) => s.trim()).filter(Boolean).map((part) => {
    let rest = part;
    const over = [];
    for (let m; (m = rest.match(ICON_WORD)) && !R3_TARGET.test(m[3]); rest = m[1]) over.push([m[2].toLowerCase(), m[3]]);
    const [link] = list(rest);
    return over.length && link ? { ...link, ...Object.fromEntries(over.reverse()) } : list(part)[0];
  }).filter(Boolean);
  const parseHeaderAction = (label, spec) => {
    const t = String(spec || '').trim().split(/\s+/).filter(Boolean);
    const iconName = t[0] || '';
    const type = (t[1] === 'toggle') ? 'toggle' : 'link';
    const target = t[2] || '';
    let reveal = '', badge = null, mobile = false;
    for (const tok of t.slice(3)) {
      if (tok === 'mobile') mobile = true;
      else if (tok === 'dropdown' || tok === 'drawer' || tok.startsWith('drawer:')) reveal = tok;
      else if (tok === 'badge' || tok.startsWith('badge:')) badge = tok.indexOf(':') >= 0 ? tok.slice(tok.indexOf(':') + 1) : '';
    }
    const side = reveal.startsWith('drawer:') ? reveal.slice(7) : (reveal === 'drawer' ? 'right' : 'right');
    const key = target || iconName;
    return { label, iconName, type, target, reveal, side, badge, mobile, key };
  };
  return {
    nav: (v) => { const navRaw = String(v || ''); return navRaw.includes('\n') ? parseNavIndented(navRaw) : parseNavFlat(navRaw); },
    footer: (v) => String(v || '').split('|').map((s) => s.trim()).filter(Boolean)
      .map((s) => { const di = s.indexOf('>>'); return di >= 0 ? s.slice(0, di).trim() : s; })
      .map((part) => { const m = part.match(/^(.*\S)\s+(\S+)$/); return m ? { label: m[1], href: m[2] } : { label: part, href: '#' }; }),
    'footer-cols': (v) => String(v || '').split(';;').map((c) => c.trim()).filter(Boolean).map((col) => {
      const firstColon = col.indexOf(':');
      const ci = firstColon >= 0 && !col.slice(0, firstColon).includes('=') ? firstColon : -1;
      const head = ci >= 0 ? col.slice(0, ci).trim() : '';
      const itemsRaw = ci >= 0 ? col.slice(ci + 1) : col;
      const items = itemsRaw.split(';').map((s) => s.trim()).filter(Boolean).map((it) => {
        const m = it.match(EQ_HREF); return m ? { label: m[1].trim(), href: m[2].trim() } : { label: it, href: '' };
      });
      return { head, items };
    }),
    'footer-social': iconWords ? social : list,
    'sidebar-social': iconWords ? social : list,
    'breadcrumb-trail': list,
    'age-gate-note-links': list,
    // ORACLE: site-core.js's parseSidebarNav is not frozen: it stays the reference renderer's
    // (editor preview) reader, so this is a standing pin between the two, not a one-off check.
    // LEGACY: parseSidebarNav as it stood before tile-lab#69, frozen.
    'sidebar-nav': sidebarNav || ((v) => String(v || '').split(';;').map((c) => c.trim()).filter(Boolean).map((col) => {
      const m = col.match(/:(?!\/\/)/);
      const ci = m ? m.index : -1;
      const head = ci >= 0 ? col.slice(0, ci).trim() : '';
      const itemsRaw = ci >= 0 ? col.slice(ci + 1) : col;
      const items = itemsRaw.split(';').map((s) => s.trim()).filter(Boolean).map((it) => {
        const m2 = it.match(EQ_HREF);
        if (!m2) return { label: it, href: '' };
        const hw = m2[2].match(/^(.*?)\^(\d+(?:\.\d+)?)$/);
        return hw ? { label: m2[1].trim(), href: hw[1], weight: Number(hw[2]) } : { label: m2[1].trim(), href: m2[2].trim() };
      });
      return { head, items };
    })),
    'header-cta': (v) => { const m = String(v || '').match(EQ_HREF); return m ? { label: m[1].trim(), href: m[2].trim() } : null; },
    'header-actions': (v) => String(v || '').split(';').map((s) => s.trim()).filter(Boolean)
      .map((part) => { const m = part.match(EQ_SPEC); return m ? parseHeaderAction(m[1].trim(), m[2].trim()) : null; })
      .filter(Boolean),
    'blog-post-cta': (v) => {
      const ctaRaw = String(v || '').trim();
      const ctaEq = ctaRaw.indexOf('=');
      return ctaRaw && ctaEq > 0 ? { label: ctaRaw.slice(0, ctaEq).trim(), href: ctaRaw.slice(ctaEq + 1).trim() } : null;
    },
    // The whole-value keys: SiteLayout (`String(meta[k]).trim()` behind a truthiness test, or
    // `String(meta[k] || '').trim()`) and lib/announce.mjs (`announce-href`, the same).
    'copyright-href': (v) => (v ? String(v).trim() : ''),
    'language-href': (v) => (v ? String(v).trim() : ''),
    'header-actions-cart-href': (v) => (v ? String(v).trim() : ''),
    'age-gate-back-url': (v) => String(v || '').trim(),
    'announce-href': (v) => announceModel({ announce: 'x', 'announce-href': v }, { safeHref: (h) => h }).href,
  };
};
const LEGACY = frozenReaders(LEGACY_EQ_HREF, LEGACY_EQ_SPEC, null, false);
const OLD = frozenReaders(R3_EQ_HREF, R3_EQ_SPEC, (v) => parseSidebarNav(v), true);  // the ORACLE

// The module's own reader for each key, in the shape the layout consumes.
const NEW = {
  nav: navMenuOf,
  footer: footerLinksOf,
  'footer-cols': footerColsOf,
  'footer-social': socialLinksOf,
  'sidebar-social': socialLinksOf,
  'breadcrumb-trail': labelHrefListOf,
  'age-gate-note-links': labelHrefListOf,
  'sidebar-nav': sidebarNavOf,
  'header-cta': headerCtaOf,
  'header-actions': headerActionsOf,
  'blog-post-cta': postCtaOf,
  'copyright-href': hrefValueOf,
  'language-href': hrefValueOf,
  'header-actions-cart-href': hrefValueOf,
  'age-gate-back-url': hrefValueOf,
  'announce-href': hrefValueOf,
};
const KEYS = Object.keys(OLD);

// Every href the OLD model took FROM THE VALUE, in reading order. `#` is the nav/footer default for a
// label with no href, `''` the footer-cols/sidebar-nav one; neither can be told from an authored
// `#` by the old model alone, so those are allowed to be absent from the module's list.
function oldHrefs(key, model) {
  const out = [];
  const walk = (n) => {
    if (n == null) return;
    if (typeof n === 'string') { out.push(n); return; }
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.items) { n.items.forEach(walk); return; }
    if (key === 'header-actions') { if (n.type === 'link' && n.target) out.push(n.target); return; }
    out.push(n.href);
    if (n.children) n.children.forEach(walk);
  };
  walk(model);
  return out;
}

// ── the corpus ───────────────────────────────────────────────────────────────────────────────────
const tracked = (...globs) => execFileSync('git', ['-C', ENGINE, 'ls-files', '-z', '--', ...globs], { encoding: 'utf8' })
  .split('\0').filter(Boolean);
const corpus = new Map(KEYS.map((k) => [k, new Set()]));
// `real`: for the tile-lab#69 compat table, the values of the keys that change touched — the
// `Label=href` keys — that the repo's docs and fixtures hold: (a), (a2) and (b), minus this change's
// own test files (their strings are the cases, not evidence). value → the first file it came from.
const LABEL_EQ_KEYS = ['footer-cols', 'sidebar-nav', 'footer-social', 'sidebar-social', 'breadcrumb-trail',
  'age-gate-note-links', 'header-cta', 'header-actions'];
const real = new Map(LABEL_EQ_KEYS.map((k) => [k, new Map()]));
const OWN_69 = ['packages/sitetile/label-href-split.test.mjs', 'packages/sitetile/label-eq.mjs'];
const add = (k, v, from = null) => {
  if (!corpus.has(k) || v == null) return;
  corpus.get(k).add(String(v));
  if (from && real.has(k) && !OWN_69.includes(from) && !real.get(k).has(String(v))) real.get(k).set(String(v), from);
};

// (a) the frontmatter of every tracked Markdown file, read by the renderer's own frontmatter parser
//     (so a `nav: |` block arrives as the value the layout sees).
let mdFiles = 0;
let docLines = 0;
for (const rel of tracked('*.md')) {
  let text;
  try { text = readFileSync(join(ENGINE, rel), 'utf8'); } catch { continue; }
  const { meta } = splitFrontmatter(text);
  let hit = false;
  for (const k of KEYS) if (meta[k] != null) { add(k, meta[k], rel); hit = true; }
  if (hit) mdFiles++;
  // (a2) every documented example: a `key: value` line anywhere in the file (a README's fenced
  //      `_site.md` sample is not frontmatter, and it is what an author copies).
  for (const m of text.matchAll(new RegExp(`^[ \\t]*(${KEYS.map((k) => k.replace(/-/g, '\\-')).join('|')}):[ \\t]*(\\S.*)$`, 'gm'))) {
    add(m[1], m[2].trim(), rel); docLines++;
  }
}
// (b) every single-line `key: value` written inside a tracked JS source (test IR, fixtures, smokes).
const KEY_RE = new RegExp(`(?:^|\\\\n|\\n|['"\`])(${KEYS.map((k) => k.replace(/-/g, '\\-')).join('|')}):[ \\t]*([^\\n'"\`]*?)(?=\\\\n|\\n|['"\`]|$)`, 'g');
let srcHits = 0;
for (const rel of tracked('*.mjs', '*.js', '*.cjs')) {
  if (rel.startsWith('packages/sitetile/chrome-links')) continue;
  let text;
  try { text = readFileSync(join(ENGINE, rel), 'utf8'); } catch { continue; }
  for (const m of text.matchAll(KEY_RE)) { const v = m[2].replace(/\\t/g, '\t').trim(); if (v && !v.includes('${')) { add(m[1], v, rel); srcHits++; } }
}
// (c) the edge corpus — every shape the grammars disagree about, written down once.
const EDGE = {
  nav: ['A /a | B /b', 'Solo', 'A /a |  | B', '  A  /a  |B /b  ', 'A B C /x?q=1#f', 'A /a >> B /b ; C /c', 'Ünï 關於 /關於/', 'A /x|y',
    '- A /a\n  - B /b\n    - C /c\n- D', '- A /a\n\t- B /b\n  - C', 'A /a\n\nB /b', '-A /a\n -B', '- /only', '- A  /a  \r\n- B /b\r', 'A\u3000/a | B /b'],
  footer: ['A /a | B /b', 'A /a >> B /b | C /c', '>> B /b', 'A >> /b', 'A/a', 'A /x>y | B /b', 'Shop https://x.example/s?a=b | C /c'],
  'footer-cols': ['Company: About=/about ;; Help & Support!: FAQ=/faq ;; --Mixed__Case 42--: A=/a',
    'About=https://x.example/about ; Help=/help', 'Heading: A=https://x.example/a', 'Soon ; A=/x:y', ': A=/a', 'H: A = /a ; B ; C=/c=d',
    'A=/a ;;; B=/b', 'H:;;', 'H: A=/a;B=/b;;H2:C=/c'],
  'sidebar-nav': ['Cats: A=/a ; B=/b^12 ;; Tags: T=/t^9.5', 'A=https://x.example/a ; B=/b', 'A=/x:y ; B=/b', 'H: A=mailto:me@x.example',
    'A=^12', 'A=/a^ ; B=/b^1.', 'A = /a^3^4', ':: A=/a', 'H: A=/a ;; ;; H2: B'],
  'footer-social': ['Facebook=https://x.example/f ; Insta = https://x.example/i', 'A=/a;B', ' ; ;', 'A=b=c', 'A =', '=x'],
  'sidebar-social': ['A=https://x.example/a'],
  'breadcrumb-trail': ['Cat=/cat ; Sub=/cat/sub', 'Cat'],
  'age-gate-note-links': ['Shop A=https://x.example/a ; Shop B=https://x.example/b'],
  'header-cta': ['Subscribe=/subscribe', 'Buy = /shop?a=b', '  Pad = /p  ', 'NoHref', 'A=/x y'],
  'header-actions': ['Cart = cart toggle cart drawer:right badge:0 ; Menu = bars toggle sidebar mobile', 'Search = magnifier link /search',
    'S = magnifier link', 'S = magnifier toggle /x', 'S = m l /a ; T = m l https://x.example/t?q=1 mobile', 'X=y', 'A = i link /a=b'],
  'blog-post-cta': ['Support us=/donate', '  Pad = /p?a=b c  ', '=/x', 'A=', 'Plain', 'A=/a=b;c'],
  'copyright-href': ['/about', '  https://x.example/  ', ''],
  'language-href': ['/language'],
  'header-actions-cart-href': ['/cart'],
  'age-gate-back-url': ['/somewhere-else', ''],
  'announce-href': ['/news', ' /a b '],
};
// tile-lab#69, synthetic (neutral hosts): links whose target holds `=` (the shape the last-`=` split
// cut in two), labels that hold `=`, and links whose last `=` is itself followed by a link (both
// shapes that must keep reading as they did). The compat test below lists, by hand, exactly which
// of these read differently.
const EDGE_69 = {
  'footer-cols': ['Shop: Item=https://shop.example/p?id=1#f ; Two=/b',
    'Item=https://shop.example/s?a=1&b=2 ; Mail=mailto:me@x.example?subject=Hi&body=a=b ; Top=#k=v ; Q=?page=2',
    'H: 1+1=2 is math=/math ; a=b=/c ; x=y=z',
    'H: Rel=page.html?x=1',
    'H: C#=F#=/langs ; Q=A?=/faq ; 2+2=4?=/quiz',
    'H: Rating=#1=/top ; x=/y=/z ; Path=/=/root',
    'H: Label== ; a=b==',
    'H: In=/login?next=/home ; Share=https://x.example/i?url=https://y.example/a',
    'H: Label=https://h.example/#section?name=/safe ; C#=F#?2=/langs ; A=/ok?x=1#part=/next ; A=/ok?foo?=https://h.example',
    'H: In=/login?next=%2Fhome'],
  'sidebar-nav': ['Tags: Sale=/tag?id=7^14 ; B=https://x.example/s?a=1', 'H: a=b=/c ; C#=F#=/langs ; x=/y=/z',
    'H: Mail=mailto:me@x.example?subject=x'],
  'footer-social': ['Shop=https://shop.example/p?id=1', 'a=b=/c ; Q=A?=/faq', 'Call=tel:+1-555-0100 ; Net=//cdn.example/x?y=1'],
  'breadcrumb-trail': ['Cat=/c?page=2 ; Sub=/c/s', 'Path=/=/root'],
  'age-gate-note-links': ['Shop A=https://x.example/a?ref=gate', 'Rating=#1=/top'],
  'sidebar-social': ['Feed=https://x.example/feed?format=rss', '2+2=4?=/quiz'],
  'header-cta': ['Buy=https://shop.example/p?id=1#f', '1+1=2 is math=/math', 'Mail=mailto:me@x.example?subject=Hi', 'Label==', 'x=/y=/z'],
  'header-actions': ['Search = magnifier link /search?q=x&l=en mobile', '1+1=2 = cart link /cart',
    'Shop = bag link https://shop.example/?a=b badge:2', 'C#=F# = globe link /langs'],
};
for (const [k, vs] of Object.entries(EDGE)) vs.forEach((v) => add(k, v));
for (const [k, vs] of Object.entries(EDGE_69)) vs.forEach((v) => add(k, v));
// (d) a seeded fuzz over every grammar's alphabet at once — offsets are where a port goes wrong.
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry32(0xC4120E);
const ATOMS = ['A', 'Shop', '關於', 'a b', '/a', '/b/c', 'https://x.example/p?q=1', '//x.example/n', 'mailto:me@x.example', '#', '/w^12', '^3', '/p;q', '/a=b',
  '/x:y', '|', ';', ';;', '=', ' = ', ':', ' >> ', '>>', '\n', '\n  - ', '\n- ', '\n\t', ' ', '  ', '\t', '\u3000', '-', 'cart', 'toggle', 'link', 'sidebar',
  'mobile', 'badge:2', 'drawer:left', '\r',
  // round 2: every other kind of whitespace the tokenizers' class holds (`\s` / trim()), and one it
  // does not (U+0085), inside paths as well as between tokens
  '\u00a0', '\u2003', '\u2028', '\u2029', '\ufeff', '\v', '\f', '\u1680', '\u202f', '\u0085', '/a\tb', '/p\u00a0q', '/c\rr', '/ls\u2028x', '/n\u0085l'];
for (const k of KEYS) for (let i = 0; i < 1500; i++) {
  let s = '';
  const n = 1 + Math.floor(rnd() * 12);
  for (let j = 0; j < n; j++) s += ATOMS[Math.floor(rnd() * ATOMS.length)];
  add(k, s);
}

// (d2) tile-lab#69: a seeded fuzz over the `Label=href` keys with the atoms the split rule turns on —
//      `=`, `?`, `#`, `&`, `key=` in and out of a query, every link-target lead, a bare path.
const EQ_ATOMS = ['A', 'a b', '=', ' = ', '==', '/', '/a', '?', '#', '&', 'k', '?k=', '&k=', '?=', '&=', '//h.example', 'https://h.example',
  'HTTP://H.example', 'mailto:m@h.example', 'tel:1', 'x.html', '^3', ';', ';;', ':', ' ', '\n', '\u2028', 'link', 'cart', 'toggle'];
const rnd69 = mulberry32(0x69);
for (const k of LABEL_EQ_KEYS) for (let i = 0; i < 3000; i++) {
  let s = '';
  const n = 1 + Math.floor(rnd69() * 10);
  for (let j = 0; j < n; j++) s += EQ_ATOMS[Math.floor(rnd69() * EQ_ATOMS.length)];
  add(k, s);
}

// (d3) the icon rows: `icon=` / `iconhost=` words after an address, by hand and fuzzed.
const ICON_KEYS = ['footer-social', 'sidebar-social'];
const EDGE_ICON = ['A=/a icon=mail', 'A=/a?x=1 icon=mail iconhost=h.example ; B=/b', 'A = /a  icon=x icon=y', 'My icon=/x', 'My icon=x',
  'A=/a icon=/x', 'A=/a icon=/x icon=y', 'icon=x', 'A icon=x icon=y', 'A=page.html icon=x', 'A=/a icon=', 'A=/a icon=x end', 'A=/a ICON=x', 'A=/a IconHost=h.example Icon=x icon=y', 'A=/a ICON=/x', 'My ICON=x', 'a=b icon=HTTP://h.example'];
const ICON_ATOMS = ['A', '=', '/a', ' ', ' ', '\u2028', ';', ' icon=x', ' iconhost=h.example', ' ICON=y', ' IconHost=i.example', ' icon=', 'icon=/b', ' icon=a=b', 'https://h.example/?k=v', 'page'];
const rndIcon = mulberry32(0x1C0);
for (const k of ICON_KEYS) {
  EDGE_ICON.forEach((v) => add(k, v));
  for (let i = 0; i < 3000; i++) add(k, Array.from({ length: 1 + Math.floor(rndIcon() * 9) }, () => ICON_ATOMS[Math.floor(rndIcon() * ICON_ATOMS.length)]).join(''));
}

test('the corpus actually holds the repo\'s own chrome values', () => {
  assert.ok(mdFiles >= 5, `expected chrome keys in several tracked .md files, found ${mdFiles}`);
  assert.ok(srcHits >= 10, `expected chrome lines in tracked sources, found ${srcHits}`);
  for (const k of KEYS) assert.ok(corpus.get(k).size > 1000, `${k}: corpus is ${corpus.get(k).size}`);
  assert.deepEqual([...CHROME_LINK_KEYS].sort(), [...KEYS].sort(), 'CHROME_LINK_KEYS must be exactly the keys this suite covers');
});

// ── tile-lab#69: the compat table ────────────────────────────────────────────────────────────────
// Where LEGACY (the last-`=` split) and the module disagree, on a given value set.
const changedOn = (sets) => {
  const out = [];
  for (const [k, vs] of sets) for (const v of vs) if (!isDeepStrictEqual(NEW[k](v), LEGACY[k](v))) out.push(`${k}: ${v}`);
  return out.sort();
};

test('compat (tile-lab#69): the touched keys\' documented examples and fixtures parse exactly as before', (t) => {
  let n = 0, multi = 0;
  for (const [k, vs] of real) {
    n += vs.size;
    for (const v of vs.keys()) if (LEGACY[k](v) !== null && [...v.split(/;/)].some((it) => (it.match(/=/g) || []).length > 1)) multi++;
  }
  assert.ok(docLines >= 5, `expected documented chrome examples in tracked .md files, found ${docLines}`);
  assert.ok(n >= 10, `the touched keys' real values are ${n}`);
  for (const [, vs] of real) for (const from of vs.values()) assert.ok(!OWN_69.includes(from), from);
  assert.deepEqual(changedOn([...real].map(([k, vs]) => [k, [...vs.keys()]])), [], 'a value that parsed before must parse identically after');
  t.diagnostic(`compat table: ${n} documented/fixture values of the ${LABEL_EQ_KEYS.length} touched keys `
    + `(${[...real].map(([k, vs]) => `${k} ${vs.size}`).join(', ')}); ${multi} hold an item with two \`=\`; 0 read differently`);
});

test('compat (tile-lab#69): of the edge values, only the cut links read differently', () => {
  // each of these was a cut link before (the label swallowed the target up to its last `=`), and
  // what followed its last `=` did not start a link
  assert.deepEqual(changedOn(Object.entries(EDGE)), [
    'footer-cols: H: A = /a ; B ; C=/c=d',
    'header-actions: A = i link /a=b',
    'header-actions: S = m l /a ; T = m l https://x.example/t?q=1 mobile',
    'header-cta: Buy = /shop?a=b',
  ]);
});

test('compat (tile-lab#69): of the synthetic values, exactly the cut links read differently', () => {
  assert.deepEqual(changedOn(Object.entries(EDGE_69)), [
    'age-gate-note-links: Shop A=https://x.example/a?ref=gate',
    'breadcrumb-trail: Cat=/c?page=2 ; Sub=/c/s',
    'footer-cols: H: In=/login?next=%2Fhome',
    'footer-cols: Item=https://shop.example/s?a=1&b=2 ; Mail=mailto:me@x.example?subject=Hi&body=a=b ; Top=#k=v ; Q=?page=2',
    'footer-cols: Shop: Item=https://shop.example/p?id=1#f ; Two=/b',
    'footer-social: Call=tel:+1-555-0100 ; Net=//cdn.example/x?y=1',
    'footer-social: Shop=https://shop.example/p?id=1',
    'header-actions: Search = magnifier link /search?q=x&l=en mobile',
    'header-actions: Shop = bag link https://shop.example/?a=b badge:2',
    'header-cta: Buy=https://shop.example/p?id=1#f',
    'header-cta: Mail=mailto:me@x.example?subject=Hi',
    'sidebar-nav: H: Mail=mailto:me@x.example?subject=x',
    'sidebar-nav: Tags: Sale=/tag?id=7^14 ; B=https://x.example/s?a=1',
    'sidebar-social: Feed=https://x.example/feed?format=rss',
  ]);
  assert.deepEqual(headerCtaOf('Buy=https://shop.example/p?id=1#f'), { label: 'Buy', href: 'https://shop.example/p?id=1#f' });
  assert.deepEqual(LEGACY['header-cta']('Buy=https://shop.example/p?id=1#f'), { label: 'Buy=https://shop.example/p?id', href: '1#f' });
});

test('compareLabelEq: old vs new readings of a list of values, only the ones that differ', () => {
  const vals = [['footer-cols', 'H: A=/a?x=1 ; B=/b'], ['footer-cols', 'H: A=/a ; B=/b'], ['nav', 'A /a?x=1'],
    ['header-cta', 'x=/y=/z'], 'Shop=https://shop.example/p?id=1', ['header-actions', 'S = m link /s?q=1']];
  const d = compareLabelEq(vals);
  assert.deepEqual(d.map((x) => [x.key, x.value]), [['footer-cols', 'H: A=/a?x=1 ; B=/b'], ['footer-social', 'Shop=https://shop.example/p?id=1'],
    ['header-actions', 'S = m link /s?q=1']]);
  assert.deepEqual(d[0].before, LEGACY['footer-cols']('H: A=/a?x=1 ; B=/b'));
  assert.deepEqual(d[0].after, footerColsOf('H: A=/a?x=1 ; B=/b'));
  assert.deepEqual(d[1].before, [{ label: 'Shop=https://shop.example/p?id', href: '1' }]);
  // and it puts the module's split back: a reader called afterwards reads the new way
  assert.deepEqual(headerCtaOf('Buy=/p?id=1'), { label: 'Buy', href: '/p?id=1' });
  // every synthetic value: compareLabelEq agrees with the frozen LEGACY readers
  const all = Object.entries(EDGE_69).flatMap(([k, vs]) => vs.map((v) => [k, v]));
  assert.deepEqual(compareLabelEq(all).map((x) => `${x.key}: ${x.value}`).sort(), changedOn(Object.entries(EDGE_69)));
  for (const x of compareLabelEq(all)) assert.deepEqual(x.before, LEGACY[x.key](x.value));
});

// Legacy first, as a property of every value in the corpus (docs, fixtures, edge, both fuzzes), not
// of chosen rows: an item whose last-`=` reading already gave a link target reads exactly as before.
test('compat (tile-lab#69): every item whose old href starts a link reads exactly as it did', (t) => {
  const { splitLabelEq, legacySplitLabelEq, splitLabelSpec, legacySplitLabelSpec, isLinkTarget } = labelEq;
  let kept = 0, moved = 0, same = 0;
  for (const k of LABEL_EQ_KEYS) for (const v of corpus.get(k)) for (const item of v.split(';')) {
    const was = legacySplitLabelEq(item);
    const now = splitLabelEq(item);
    assert.equal(now === null, was === null, `an item splits now iff it split before: ${JSON.stringify(item)}`);
    if (was && isLinkTarget(was.rest)) { assert.deepEqual(now, was, JSON.stringify(item)); kept++; }
    else if (was && !isDeepStrictEqual(now, was)) {
      assert.ok(isLinkTarget(now.rest) && now.restAt < was.restAt, `a moved split moves left, onto a link target: ${JSON.stringify(item)}`);
      moved++;
    } else if (was) same++;
    const wasS = legacySplitLabelSpec(item);
    const nowS = splitLabelSpec(item);
    assert.equal(nowS === null, wasS === null, `spec: ${JSON.stringify(item)}`);
    if (wasS && isLinkTarget(wasS.rest.trim().split(/\s+/)[2] || '')) assert.deepEqual(nowS, wasS, `spec: ${JSON.stringify(item)}`);
  }
  assert.ok(kept > 1000 && moved > 100 && same > 1000, `kept ${kept}, moved ${moved}, same ${same}`);
  t.diagnostic(`items: ${kept} old readings that were links kept verbatim; ${moved} cut links now read from where the link starts; ${same} others unchanged`);
});

for (const k of KEYS) {
  test(`parity: ${k} — the module reads every value exactly as the old inline reader did`, () => {
    for (const v of corpus.get(k)) assert.deepEqual(NEW[k](v), OLD[k](v), `${k}: ${JSON.stringify(v)}`);
    // non-string meta values (a YAML-less parser never produces them, but the readers coerce them)
    for (const v of [undefined, null, '', 0, false]) assert.deepEqual(NEW[k](v), OLD[k](v), `${k}: ${String(v)}`);
  });

  test(`spans: ${k} — every reported href is its exact characters, and none the old reader read is missing`, () => {
    for (const v of corpus.get(k)) {
      const links = parseChromeLinks(k, v);
      let last = -1;
      for (const l of links) {
        assert.equal(v.slice(l.start, l.end), l.href, `${k}: span of ${JSON.stringify(l)} in ${JSON.stringify(v)}`);
        assert.ok(l.href.length > 0 && l.start > last, `${k}: links are non-empty and in order in ${JSON.stringify(v)}`);
        last = l.start;
      }
      const want = oldHrefs(k, OLD[k](v));
      let i = 0;
      for (const h of want) {
        if (i < links.length && links[i].href === h) { i++; continue; }
        assert.ok(h === '#' || h === '', `${k}: old reader's href ${JSON.stringify(h)} is not reported for ${JSON.stringify(v)}`);
      }
      assert.equal(i, links.length, `${k}: module reports links the old reader never read in ${JSON.stringify(v)}`);
    }
  });

  test(`round-trip law: ${k} — writing a link's own href back is the identity`, () => {
    for (const v of corpus.get(k)) for (const l of parseChromeLinks(k, v)) assert.equal(withHref(k, v, l, l.href), v, `${k}: ${JSON.stringify(v)} @${l.start}`);
  });
}

// The parse with every href (and what an href decides: a header action's target and key) masked.
function maskHrefs(key, model) {
  if (model == null || typeof model === 'string') return model == null ? model : '·';
  return JSON.parse(JSON.stringify(model, (name, val) => (
    name === 'href' || (key === 'header-actions' && (name === 'target' || name === 'key')) ? '·' : val)));
}

// A path built from every character any of the grammars treats as syntax.
const HOSTILE = ['/Jane;Doe/new/', '/a b/', '/p|q/', '/x>>y/', '/k=v/', '/c:d/', '/w^12', '/tab\there/', '/ideo\u3000space/', '/all ;|=:>>^\t/',
  '/back\\slash/', '/\\\\x.example/net', '/50%off/', '/pre%3Bencoded/', '/caf%C3%A9/', '/nb\u00a0sp/', '/cr\rhere/', '/lf\nhere/', '/ls\u2028x/', '/em\u2003x/', '/bom\ufeffx/', '/vt\vx/', '/ff\fx/', '/nel\u0085x/', '/c0\u0001x/'];

// 🩸 round 2 (review of #278): the hostile test used to check only that the PARSER read the target
// back. `/a\tb` written raw into a whole-value key reads back as `/a\tb`, and a browser's URL parser
// then deletes the tab and goes to `/ab` — a different page, with every assertion here green. So
// each write is now also checked where the visitor's browser resolves it: the written href must
// reach the same URL as the target does when its whitespace and controls are taken as data
// (percent-encoded). The writer's own path-syntax escapes (`%3B` for `;` …) are equivalences the
// design accepts, so both sides have those decoded before comparing.
const BASE = 'https://site.example/dir/page';
// 🩸 round 3: the expected destination is encodeTarget(target) — the module's one canonical
// encoding — not a hand list of what to encode (round 2's list missed `\`, which a URL parser turns
// into `/`). See the BMP oracle test below.
const SYNTAX_ESC = /%(3B|3D|3A|5E|7C|3E)/gi;
const dest = (h) => new URL(h, BASE).href.replace(SYNTAX_ESC, (m) => decodeURIComponent(m));
for (const k of KEYS) {
  test(`writer: ${k} — a hostile href lands as one link, decoding to what was asked, with nothing else moved`, () => {
    let wrote = 0;
    for (const v of corpus.get(k)) {
      const links = parseChromeLinks(k, v);
      for (let idx = 0; idx < links.length; idx++) for (const target of HOSTILE) {
        let out;
        try { out = withHref(k, v, links[idx], target); } catch (e) {
          assert.match(String(e && e.message), /^withHref: /, `${k}: withHref failed with something other than its refusal`);
          continue;
        }
        wrote++;
        const after = parseChromeLinks(k, out);
        assert.equal(after.length, links.length, `${k}: link count moved in ${JSON.stringify(out)}`);
        // (round 3: was `decodeURIComponent(written) === target`, which cannot hold once a target
        // carries its own `%` — a bare one throws, a valid escape decodes away. Where the browser
        // goes is the property; the destination check below is that oracle.)
        assert.equal(dest(after[idx].href), dest(encodeTarget(target)), `${k}: ${JSON.stringify(out)} does not reach ${JSON.stringify(target)}`);
        assert.ok(!/[\s\u0000-\u001f\u007f]/.test(after[idx].href), `${k}: whitespace or a control reached the value raw: ${JSON.stringify(out)}`);
        assert.equal(after[idx].start, links[idx].start);
        assert.equal(out.slice(0, links[idx].start), v.slice(0, links[idx].start), 'nothing before the link moves');
        assert.equal(out.slice(after[idx].end), v.slice(links[idx].end), 'nothing after the link moves');
        // every other link is where and what it was…
        for (let j = 0; j < links.length; j++) {
          assert.equal(after[j].label, links[j].label, `${k}: label ${j} moved in ${JSON.stringify(out)}`);
          if (j !== idx) assert.equal(after[j].href, links[j].href, `${k}: link ${j} moved in ${JSON.stringify(out)}`);
        }
        // …and so is everything in the parse that is not an href (labels, headings, tree, weights, flags)
        assert.deepEqual(maskHrefs(k, NEW[k](out)), maskHrefs(k, NEW[k](v)), `${k}: ${JSON.stringify(v)} → ${JSON.stringify(out)}`);
      }
    }
    assert.ok(wrote > 0, `${k}: the writer never succeeded`);
  });
}

test('writer (review #278): a tab inside a path is written %09, so the browser does not delete it', () => {
  // the reviewer's reproducer, verbatim
  const v = 'Go=/old';
  const out = withHref('blog-post-cta', v, parseChromeLinks('blog-post-cta', v)[0], '/a\tb');
  assert.equal(out, 'Go=/a%09b');
  assert.equal(new URL(postCtaOf(out).href, BASE).pathname, '/a%09b');
  for (const k of ['copyright-href', 'language-href', 'header-actions-cart-href', 'age-gate-back-url', 'announce-href']) {
    assert.equal(withHref(k, '/old', parseChromeLinks(k, '/old')[0], '/a\tb'), '/a%09b', k);
  }
});

test('writer (review #278 r2): a backslash in a path is written %5C, so the browser does not turn it into /', () => {
  // the reviewer's reproducer, verbatim
  const v = 'Go=/old';
  const out = withHref('blog-post-cta', v, parseChromeLinks('blog-post-cta', v)[0], '/a\\b');
  assert.equal(out, 'Go=/a%5Cb');
  assert.equal(new URL(postCtaOf(out).href, BASE).href, 'https://site.example/a%5Cb');
  assert.equal(withHref('copyright-href', '/old', parseChromeLinks('copyright-href', '/old')[0], '/a\\b'), '/a%5Cb');
  assert.equal(withHref('nav', 'A /old', parseChromeLinks('nav', 'A /old')[0], '/a\\b'), 'A /a%5Cb');
  // a leading `/\` would otherwise be a network-path reference to another host
  const net = withHref('copyright-href', '/old', parseChromeLinks('copyright-href', '/old')[0], '/\\x.example/p');
  assert.equal(new URL(net, BASE).host, 'site.example');
});

test('encodeTarget: the canonical encoding — path data encoded, escapes, query and fragment kept', () => {
  assert.equal(encodeTarget('/a\\b'), '/a%5Cb');
  assert.equal(encodeTarget('/50%off/'), '/50%25off/');           // a bare `%` is data
  assert.equal(encodeTarget('/caf%C3%A9/'), '/caf%C3%A9/');       // a valid escape is an escape
  assert.equal(encodeTarget('/café/'), '/caf%C3%A9/');
  assert.equal(encodeTarget('/a b"c<d>e`f{g}h'), '/a%20b%22c%3Cd%3Ee%60f%7Bg%7Dh');
  assert.equal(encodeTarget('/Jane;Doe/=:@!$&\'()*+,-._~/'), '/Jane;Doe/=:@!$&\'()*+,-._~/');
  assert.equal(encodeTarget('/p?q=a b\\c%#f g'), '/p?q=a%20b\\c%#f%20g'); // past the path only whitespace/controls
  assert.equal(encodeTarget('https://x.example:8443/a\\b?x'), 'https://x.example:8443/a%5Cb?x');
});

test('writer: the always-encoded URL set is exactly what new URL() resolves differently — derived, not listed', () => {
  // The oracle: a target `/a<c>b` written raw reaches a different URL than its canonical encoding
  // does ⇒ c must always be encoded. Computed here over every BMP code point and astral samples;
  // the module's set must be exactly this set, and every write must reach the canonical URL.
  const resolve = (h) => { try { return new URL(h, BASE).href; } catch { return null; } };
  const fragile = [];
  const astral = ['\u{1F600}', '\u{20000}', '\u{E0001}', '\u{10FFFF}'];
  const chars = [];
  for (let cp = 0; cp <= 0xffff; cp++) if (cp < 0xd800 || cp > 0xdfff) chars.push(String.fromCharCode(cp));
  chars.push(...astral);
  const old = parseChromeLinks('copyright-href', '/old')[0];
  for (const c of chars) {
    const target = `/a${c}b`;
    if (resolve(target) !== resolve(encodeTarget(target))) fragile.push(c);
    const out = withHref('copyright-href', '/old', old, target);
    assert.equal(resolve(out), resolve(encodeTarget(target)), `U+${c.codePointAt(0).toString(16)}: ${JSON.stringify(out)} goes somewhere else`);
    // and in a grammar with syntax of its own, the destination holds too (syntax escapes aside)
    let n;
    try { n = withHref('footer-social', 'A=/old', parseChromeLinks('footer-social', 'A=/old')[0], target); } catch { continue; }
    assert.equal(dest(parseChromeLinks('footer-social', n)[0].href), dest(encodeTarget(target)), `footer-social U+${c.codePointAt(0).toString(16)}`);
  }
  assert.deepEqual([...urlFragileChars()].sort(), fragile.sort(), 'the module\'s URL set must be exactly the oracle\'s failing set');
  // the reviewer's two cases are in it (a sanity floor, not the definition)
  assert.ok(fragile.includes('\\') && fragile.includes('\t'), JSON.stringify(fragile));
});

test('writer: a lone surrogate has no URL spelling and is refused', () => {
  assert.throws(() => withHref('copyright-href', '/old', parseChromeLinks('copyright-href', '/old')[0], '/a\ud800b'), /^Error: withHref: /);
});

test('writer: the encoded set is the tokenizers\' own whitespace class — every code point trim() removes', () => {
  // Every reader here cuts on `\s`, `\S`, trim() or split(/\s+/); in ECMAScript those are one set
  // (WhiteSpace ∪ LineTerminator). Derive it from trim() over the whole BMP rather than listing it,
  // and require the writer to encode each member in the most permissive key (a whole value, where
  // only the ends are cut) — the key where a raw one would otherwise have read back as "the same link".
  let members = 0;
  for (let cp = 0; cp <= 0xffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const c = String.fromCharCode(cp);
    const ws = c.trim() === '';
    assert.equal(/\s/.test(c), ws, `U+${cp.toString(16)}: \\s and trim() disagree`);
    assert.equal(('x' + c + 'y').split(/\s+/).length === 2, ws, `U+${cp.toString(16)}: split(/\\s+/) and trim() disagree`);
    if (!ws && cp > 0x1f && cp !== 0x7f) continue;
    members += ws ? 1 : 0;
    const out = withHref('copyright-href', '/old', parseChromeLinks('copyright-href', '/old')[0], `/a${c}b`);
    assert.equal(out, `/a${encodeURIComponent(c)}b`, `U+${cp.toString(16)} must be percent-encoded`);
  }
  assert.ok(members >= 25, `the whitespace class has ${members} members`);
  // …and a character outside it is not syntax, so it is written as asked
  assert.equal(withHref('copyright-href', '/old', parseChromeLinks('copyright-href', '/old')[0], '/n\u0085l'), '/n\u0085l');
});

test('writer: an href that begins or ends in whitespace is refused — every reader would cut it off', () => {
  for (const [k, v] of [['copyright-href', '/old'], ['blog-post-cta', 'Go=/old'], ['nav', 'A /old'], ['footer-social', 'A=/old']]) {
    for (const t of [' /x', '/x ', '\t/x', '/x\u00a0', '\u3000/x']) {
      assert.throws(() => withHref(k, v, parseChromeLinks(k, v)[0], t), /^Error: withHref: /, `${k}: ${JSON.stringify(t)}`);
    }
  }
});

test('writer: the brief\'s own example — `;` in a `label=href` list is written as %3B', () => {
  const v = 'Home=/ ; Jane=/old/ ; Shop=/shop';
  const [, jane] = parseChromeLinks('footer-social', v);
  assert.equal(withHref('footer-social', v, jane, '/Jane;Doe/new/'), 'Home=/ ; Jane=/Jane%3BDoe/new/ ; Shop=/shop');
  // …but in nav, where `;` is not syntax, the readable spelling survives as one link
  const n = 'Home / | Jane /old/';
  assert.equal(withHref('nav', n, parseChromeLinks('nav', n)[1], '/Jane;Doe/new/'), 'Home / | Jane /Jane;Doe/new/');
  // and `|` in nav is
  assert.equal(withHref('nav', n, parseChromeLinks('nav', n)[1], '/a|b/'), 'Home / | Jane /a%7Cb/');
});

test('writer: a footer item keeps its collapsed `>>` tail, and `>>` in its new href is encoded', () => {
  const v = 'A /a >> B /b | C /c';
  const [a] = parseChromeLinks('footer', v);
  assert.deepEqual(a, { label: 'A', href: '/a', start: 2, end: 4 });
  assert.equal(withHref('footer', v, a, '/x>>y'), 'A /x%3E%3Ey >> B /b | C /c');
});

test('writer: a query keeps its delimiters — a grammar that cannot hold them raw refuses', () => {
  const list = 'A=/old ; B=/b';
  const a = parseChromeLinks('footer-social', list)[0];
  // tile-lab#69: when what follows an item's last `=` does not start a link, the item splits at the
  // first `=` that is followed by one, so this `=` in a query is held raw (it used to be refused:
  // the last-`=` split would have cut the link)
  assert.equal(withHref('footer-social', list, a, '/new?x=1'), 'A=/new?x=1 ; B=/b');
  assert.throws(() => withHref('footer-social', list, a, '/new?x;y'), /^Error: withHref: /);
  // whitespace and never-valid characters in a query are still encoded
  assert.equal(withHref('footer-social', list, a, '/new?qa b'), 'A=/new?qa%20b ; B=/b');
  // where `=` / `;` are not syntax, the query is written as asked
  const n = 'A /old | B /b';
  assert.equal(withHref('nav', n, parseChromeLinks('nav', n)[0], '/new?x=1;y=2#f:g'), 'A /new?x=1;y=2#f:g | B /b');
  const c = 'Go=/old';
  assert.equal(withHref('blog-post-cta', c, parseChromeLinks('blog-post-cta', c)[0], '/new?x=1;y'), 'Go=/new?x=1;y');
});

test('writer: a sidebar-nav `^weight` stays the weight, and a `^n` in the new href is encoded', () => {
  const v = 'Tags: A=/a^12 ; B=/b';
  const [a, b] = parseChromeLinks('sidebar-nav', v);
  assert.deepEqual([a.href, b.href], ['/a', '/b']);
  assert.equal(withHref('sidebar-nav', v, a, '/new'), 'Tags: A=/new^12 ; B=/b');
  assert.equal(withHref('sidebar-nav', v, b, '/c^3'), 'Tags: A=/a^12 ; B=/c%5E3');
  assert.deepEqual(sidebarNavOf(withHref('sidebar-nav', v, b, '/c^3'))[0].items[1], { label: 'B', href: '/c%5E3' });
});

test('writer: a scheme and an authority keep their colons; a colon that would become a group heading is encoded', () => {
  const v = 'A=/old ; B=/b';
  const [a] = parseChromeLinks('sidebar-nav', v);
  assert.equal(withHref('sidebar-nav', v, a, 'https://x.example/p'), 'A=https://x.example/p ; B=/b');
  // a port's colon is the headless group's first bare colon, and an authority cannot be encoded
  assert.throws(() => withHref('sidebar-nav', v, a, 'https://x.example:8443/p'), /^Error: withHref: /);
  assert.equal(withHref('sidebar-nav', v, a, '/c:d'), 'A=/c%3Ad ; B=/b');
  // a headless group's first bare colon IS the heading separator, and `mailto:` cannot be encoded
  assert.throws(() => withHref('sidebar-nav', v, a, 'mailto:me@x.example'), /^Error: withHref: /);
  // under a heading it is just a link
  const h = 'H: A=/old';
  assert.equal(withHref('sidebar-nav', h, parseChromeLinks('sidebar-nav', h)[0], 'mailto:me@x.example'), 'H: A=mailto:me@x.example');
  assert.equal(withHref('sidebar-nav', h, parseChromeLinks('sidebar-nav', h)[0], 'https://x.example:8443/a b'), 'H: A=https://x.example:8443/a%20b');
});

test('writer: an indented nav keeps its tree when a child moves', () => {
  const v = '- Shop /shop\n  - Hats /shop/hats\n  - Bags /shop/bags\n- About /about';
  const links = parseChromeLinks('nav', v);
  assert.deepEqual(links.map((l) => l.href), ['/shop', '/shop/hats', '/shop/bags', '/about']);
  const out = withHref('nav', v, links[1], '/new hats/');
  assert.equal(out, '- Shop /shop\n  - Hats /new%20hats/\n  - Bags /shop/bags\n- About /about');
  assert.equal(navMenuOf(out)[0].children[0].href, '/new%20hats/');
});

test('writer: a stale or foreign link, an empty href, and an unknown key are refused', () => {
  const v = 'A /a | B /b';
  assert.throws(() => withHref('nav', v, { label: 'A', href: '/zz', start: 2, end: 4 }, '/x'), /^Error: withHref: /);
  assert.throws(() => withHref('nav', v, { label: 'A', href: '/a', start: 1, end: 3 }, '/x'), /^Error: withHref: /);
  assert.throws(() => withHref('nav', v, parseChromeLinks('nav', v)[0], ''), /^Error: withHref: /);
  assert.throws(() => withHref('cell-cta', v, { start: 0, end: 1, href: 'A' }, '/x'), /^Error: withHref: /);
  assert.deepEqual(parseChromeLinks('cell-cta', 'A=/a'), []);
});

test('writer: a line break never reaches the value raw, so a one-line key stays one line', () => {
  for (const k of ['copyright-href', 'blog-post-cta', 'header-cta']) {
    const v = k === 'copyright-href' ? '/old' : 'Go=/old';
    const out = withHref(k, v, parseChromeLinks(k, v)[0], '/a\nb');
    assert.ok(!/[\r\n]/.test(out), `${k}: ${JSON.stringify(out)}`);
    assert.equal(decodeURIComponent(parseChromeLinks(k, out)[0].href), '/a\nb');
  }
});

test('legacy names: parseNavPart / parseNavIndented / parseNavFlat keep their shapes for vendored readers', () => {
  assert.deepEqual(parseNavPart('A B /x'), { label: 'A B', href: '/x' });
  assert.deepEqual(parseNavPart('Solo'), { label: 'Solo', href: '#' });
  assert.deepEqual(parseNavFlat('A /a | B'), [{ label: 'A', href: '/a', children: [] }, { label: 'B', href: '#', children: [] }]);
  assert.deepEqual(parseNavIndented('- A /a\n  - B /b'), [{ label: 'A', href: '/a', children: [{ label: 'B', href: '/b', children: [] }] }]);
  // and nothing about where an href sits leaks into the objects a template or a JSON diff sees
  assert.deepEqual(Object.keys(navMenuOf('A /a')[0]), ['label', 'href', 'children']);
  assert.deepEqual(Object.keys(sidebarNavOf('A=/a^2')[0].items[0]), ['label', 'href', 'weight']);
});
