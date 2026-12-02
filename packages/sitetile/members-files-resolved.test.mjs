// A reference with a base on a public page keeps its file public as the browser resolves it
// (astro/members-files-pass.mjs): `./rel.jpg`, `../rel.jpg`, encoded dots, empty and dot segments,
// backslashes and a query or fragment after the name all reach the same file, so a members-only post
// that also shows it must not take it off the public page.
//   run: node packages/sitetile/members-files-resolved.test.mjs   (globbed into scripts/test.sh)
//
// A reference in an HTML page (src, srcset, href, poster, url()), a CSS file (url()) or markdown is
// resolved with the URL parser against every address the file is served at (a page with and without
// its trailing slash) and the page's <base>. Text with no base keeps the folder-suffix match.
// The failure direction is stated by the property test at the end: no generated spelling of a public
// reference leaves its file members-only, and a file nothing public names stays members-only.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyMembersFiles } from './astro/members-files-pass.mjs';

const ORIGIN = 'https://members.example';
const work = mkdtempSync(join(tmpdir(), 'members-files-resolved-'));

const writeTree = (root, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
};
const page = (body, head = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;

/** A built site whose one members-only post shows `shown`, with `out` written to the output (media
 *  also to public/) and `content` to the site's content/. Returns the pass's result. */
function run({ shown, out = {}, content = {} }) {
  const root = mkdtempSync(join(work, 'site-'));
  const media = Object.fromEntries(shown.map((p) => [p.slice(1), 'x']));
  writeTree(join(root, 'out'), {
    'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: ['/devlog/secret'] }),
    'devlog/secret/index.html': page(shown.map((p) => `<img src="${p}">`).join('')),
    ...out,
    ...media,
  });
  writeTree(join(root, 'public'), media);
  writeTree(join(root, 'content'), content);
  return applyMembersFiles(join(root, 'out'), { publicDir: join(root, 'public'), contentDir: join(root, 'content'), site: ORIGIN });
}
const kept = (r) => Object.fromEntries(r.files.public.map((p) => [p.path, p.because]));

test('resolved: ./rel.jpg and ../rel.jpg on public pages in /devlog/ keep /devlog/rel.jpg public', () => {
  for (const [rel, src] of [['devlog/index.html', './rel.jpg'], ['devlog/pub/index.html', './rel.jpg'], ['devlog/pub/index.html', '../rel.jpg']]) {
    const r = run({ shown: ['/devlog/rel.jpg'], out: { [rel]: page(`<img src="${src}">`) } });
    assert.deepEqual(r.files.gated, [], `${rel} ${src}`);
    assert.equal(kept(r)['/devlog/rel.jpg'], `${rel} names it`);
  }
});

test('resolved: markdown ![](./rel.jpg) in a content/ page under /devlog/ keeps /devlog/rel.jpg public', () => {
  const r = run({ shown: ['/devlog/rel.jpg'], content: { 'devlog/pub.md': '---\ntitle: Pub\n---\n![](./rel.jpg)\n' } });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/devlog/rel.jpg'], 'content/devlog/pub.md names it');
});

test('resolved: %2E%2E/rel.jpg and %2e%2e/rel.jpg keep /devlog/rel.jpg public', () => {
  for (const src of ['%2E%2E/rel.jpg', '%2e%2e/rel.jpg']) {
    const r = run({ shown: ['/devlog/rel.jpg'], out: { 'devlog/pub/index.html': page(`<img src="${src}">`) } });
    assert.deepEqual(r.files.gated, [], src);
  }
});

test('resolved: images/./a.jpg, images//a.jpg, /images//a.jpg and /images/./a.jpg keep /images/a.jpg public', () => {
  for (const src of ['images/./a.jpg', 'images//a.jpg', '/images//a.jpg', '/images/./a.jpg']) {
    const r = run({ shown: ['/images/a.jpg'], out: { 'index.html': page(`<img src="${src}">`) } });
    assert.deepEqual(r.files.gated, [], src);
    assert.equal(kept(r)['/images/a.jpg'], 'index.html names it');
  }
});

test('resolved: ./rel.jpg?v=2, a backslash ..\\rel.jpg and a CSS file url(../img/./k.jpg) keep their files public', () => {
  const r = run({
    shown: ['/devlog/rel.jpg', '/devlog/q.jpg', '/img/k.jpg'],
    out: {
      'devlog/pub/index.html': page('<img src="./q.jpg?v=2#top"><img srcset="..\\rel.jpg 2x">'),
      'css/site.css': '.x{background:url(../img/./k.jpg)}\n',
    },
  });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/img/k.jpg'], 'css/site.css names it');
});

test('resolved: a page\'s <base href="/media/"> resolves ./k.jpg to /media/k.jpg', () => {
  const r = run({ shown: ['/media/k.jpg'], out: { 'index.html': page('<img src="./k.jpg">', '<base href="/media/">') } });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/media/k.jpg'], 'index.html names it');
});

test('folder rule: xb/./a.jpg has a dot segment before the name, so the text scan reads a.jpg as a bare name and /b/a.jpg stays public', () => {
  const r = run({ shown: ['/b/a.jpg'], out: { 'index.html': page('<img src="xb/./a.jpg"><img src="/xb/./a.jpg">') } });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/b/a.jpg'], 'index.html names it');
});

// ── the failure direction, by property ──────────────────────────────────────────────────────────

const SEED = 20261202;
const CASES = 250;
const TARGET = ['devlog', 'media', 'k.jpg'];
const DECOY = '/devlog/media/other.jpg';

/** The public places a spelling is written into: where, the address the reference is written for
 *  (its folder), the markup, and whether a backslash is read as a separator there. */
const FORMS = [
  { form: 'src', base: ['devlog', 'pub'], put: (s) => ({ out: { 'devlog/pub/index.html': page(`<img src="${s}">`) } }), backslash: true, html: true },
  { form: 'srcset', base: ['devlog', 'pub'], put: (s) => ({ out: { 'devlog/pub/index.html': page(`<img src="/x.png" srcset="/y.png 1x, ${s} 2x">`) } }), backslash: true, html: true },
  { form: 'inline url()', base: ['devlog', 'pub'], put: (s) => ({ out: { 'devlog/pub/index.html': page(`<div style="background:url('${s}')"></div>`) } }) },
  { form: 'CSS file url()', base: ['devlog', 'css'], put: (s) => ({ out: { 'devlog/css/site.css': `.h{background-image:url("${s}")}\n` } }) },
  { form: 'markdown', base: ['devlog', 'pub'], put: (s) => ({ content: { 'devlog/pub.md': `---\ntitle: Pub\n---\n![k](${s})\n` } }) },
];

function spelling(rnd, { base, backslash, html }) {
  const pick = (a) => a[rnd(a.length)];
  const enc = (seg) => [...seg].map((c) => (rnd(4) === 0 ? '%' + (rnd(2) ? c.charCodeAt(0).toString(16).toUpperCase() : c.charCodeAt(0).toString(16).toLowerCase()) : c)).join('');
  const dir = TARGET.slice(0, -1);
  let common = 0;
  while (common < base.length && common < dir.length && base[common] === dir[common]) common++;
  const absolute = rnd(5) === 0;
  let segs;
  if (absolute) segs = ['', ...TARGET];
  else {
    const up = base.length - common + rnd(base.length - (base.length - common) + 2); // into the shared folder, or above it
    const at = Math.max(0, base.length - up);
    segs = [...Array(up).fill('..'), ...TARGET.slice(at)];
  }
  // noise: `.` anywhere after the start, `zz/..` anywhere, an empty segment where no `..` follows
  for (let n = rnd(4); n > 0; n--) {
    const kind = rnd(3);
    const from = absolute ? 1 : 0;
    const i = from + rnd(segs.length - from);
    if (kind === 0) segs.splice(i, 0, '.');
    else if (kind === 1) segs.splice(i, 0, 'zz', '..');
    else if (i > from && segs[i] !== '..' && !segs.slice(i).includes('..')) segs.splice(i, 0, '');
  }
  if (!absolute && segs[0] === '' ) segs.shift();
  let s = segs.map((seg) => (seg === '' ? '' : enc(seg))).join('\u0000');
  s = s.replace(/\u0000/g, () => (backslash && rnd(3) === 0 ? '\\' : html && rnd(6) === 0 ? '&#x2F;' : '/'));
  if (s.startsWith('\\\\') || s.startsWith('//') || s.startsWith('/\\') || s.startsWith('\\/')) s = '/' + s.replace(/^[\\/]+/, '');
  return s + pick(['', '', '?v=2', '#top', '?a=1#b']);
}

test(`property: ${CASES} generated spellings (seed ${SEED}) of a public reference never leave the file members-only, and a file nothing public names always is`, () => {
  let state = SEED;
  const rnd = (k) => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 8) % k; };
  const leaks = [];
  const lost = [];
  const perForm = {};
  for (let i = 0; i < CASES; i++) {
    const f = FORMS[i % FORMS.length];
    const s = spelling(rnd, f);
    const r = run({ shown: ['/' + TARGET.join('/'), DECOY], ...f.put(s) });
    perForm[f.form] = (perForm[f.form] || 0) + 1;
    if (r.files.gated.includes('/' + TARGET.join('/'))) lost.push(`${f.form}: ${s}`);
    if (!r.files.gated.includes(DECOY)) leaks.push(`${f.form}: ${s}`);
  }
  console.log(`  · property: seed ${SEED}, ${CASES} cases, ${JSON.stringify(perForm)}, kept public ${CASES - lost.length}, decoy members-only ${CASES - leaks.length}`);
  assert.deepEqual(lost.slice(0, 10), [], `${lost.length} spellings left the file members-only`);
  assert.deepEqual(leaks.slice(0, 10), [], `${leaks.length} cases made an unnamed file public`);
});
