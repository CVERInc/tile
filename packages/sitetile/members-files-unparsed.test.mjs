// A name outside a parsed reference keeps every file of that name public, whatever folder is written
// before it (astro/members-files-pass.mjs). The text scan reads every public text as written,
// HTML-unescaped, percent-decoded and with CSS escapes decoded and TAB, LF and CR removed.
// Also here: an unquoted `url()` whose hex escape ends with a space, the page base a browser picks,
// and the site's query-string redirect table as a public place.
//   run: node packages/sitetile/members-files-unparsed.test.mjs   (globbed into scripts/test.sh)
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ACTIVATION, QUERY_REDIRECTS_INPUT, addressesOf, applyMembersFiles, cssUrls, membersFilesPass } from './astro/members-files-pass.mjs';

const ORIGIN = 'https://members.example';
const work = mkdtempSync(join(tmpdir(), 'members-files-unparsed-'));

const writeTree = (root, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
};
const page = (body, head = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;

/** A built site whose one members-only post shows `shown`; `out` goes to the output (media also to
 *  public/), `content` to the site's content/. Returns the site's directories. */
function site({ shown, out = {}, content = {} }) {
  const root = mkdtempSync(join(work, 'site-'));
  const media = Object.fromEntries(shown.map((p) => [p.slice(1), 'x']));
  writeTree(join(root, 'out'), {
    'reef-verdict.json': JSON.stringify({ schemaVersion: 1, paths: ['/devlog/secret'] }),
    'devlog/secret/index.html': page(shown.map((p) => `<img src="${encodeURI(p).replace(/&/g, '&amp;')}">`).join('')),
    ...out,
    ...media,
  });
  writeTree(join(root, 'public'), media);
  writeTree(join(root, 'content'), content);
  return { root, out: join(root, 'out'), publicDir: join(root, 'public'), contentDir: join(root, 'content') };
}
const run = (o, extra = {}) => {
  const s = site(o);
  return applyMembersFiles(s.out, { publicDir: s.publicDir, contentDir: s.contentDir, site: ORIGIN, ...extra });
};
const kept = (r) => Object.fromEntries(r.files.public.map((p) => [p.path, p.because]));

// ── the fallback: ./, ../, dot and empty segments outside a parsed reference ─────────────────────

const P = 'devlog/pub/index.html'; // a public post at /devlog/pub/: `../rel.jpg` is /devlog/rel.jpg

test('fallback: ./ and ../ in attributes, elements and files no parser reads keep /devlog/rel.jpg public', () => {
  for (const [label, out] of [
    ['data-src', { [P]: page('<img data-src="../rel.jpg" class="lazy">') }],
    ['data-bg with a <base>', { 'index.html': page('<div data-bg="./rel.jpg"></div>', '<base href="/devlog/">') }],
    ['body background', { [P]: '<!DOCTYPE html><html><head></head><body background="../rel.jpg"></body></html>' }],
    ['imagesrcset', { [P]: page('', '<link rel="preload" as="image" imagesrcset="../rel.jpg 1x">') }],
    ['image-set string in a style attribute', { [P]: page('<div style="background-image:image-set(\'../rel.jpg\' 1x)"></div>') }],
    ['image-set string in a CSS file', { 'devlog/css/x.css': '.a{background-image:image-set("../rel.jpg" 1x)}' }],
    ['noscript', { [P]: page('<noscript><img src="../rel.jpg"></noscript>') }],
    ['srcdoc', { [P]: page('<iframe srcdoc="<img src=\'../rel.jpg\'>"></iframe>') }],
    ['meta refresh', { [P]: page('', '<meta http-equiv="refresh" content="0;url=../rel.jpg">') }],
    ['inline script', { [P]: page('<script>new Image().src = "../rel.jpg";</script>') }],
    ['JSON-LD', { [P]: page('', '<script type="application/ld+json">{"image":"../rel.jpg"}</script>') }],
    ['SVG file', { 'devlog/g.svg': '<svg xmlns="http://www.w3.org/2000/svg"><image href="./rel.jpg"/></svg>' }],
    ['web manifest', { 'devlog/app.webmanifest': '{"icons":[{"src":"./rel.jpg"}]}' }],
    ['escaped HTML in a feed', { 'devlog/feed.xml': '<feed><entry><content type="html">&lt;img src="./rel.jpg"&gt;</content></entry></feed>' }],
    ['JS file', { 'devlog/app.js': 'fetch("./rel.jpg")' }],
    ['a page also answered at a rewritten address', { '_redirects': '/devlog/latest /p/gallery/ 200\n', 'p/gallery/index.html': page('<img src="./rel.jpg">') }],
  ]) {
    const r = run({ shown: ['/devlog/rel.jpg'], out });
    assert.deepEqual(r.files.gated, [], label);
  }
});

test('fallback: dot and empty segments after a folder, encoded dots, a lone leading / and a misplaced <base> keep the file public', () => {
  for (const [label, out] of [
    ['/devlog/./rel.jpg', { 'index.html': page('<img data-src="/devlog/./rel.jpg">') }],
    ['/devlog//rel.jpg', { 'index.html': page('<img data-src="/devlog//rel.jpg">') }],
    ['%2E%2E/rel.jpg', { [P]: page('<img data-src="%2E%2E/rel.jpg">') }],
    ['devlog/./rel.jpg in an RSS item', { 'rss.xml': '<rss><item><description>&lt;img src="devlog/./rel.jpg"&gt;</description></item></rss>' }],
    ['"../devlog/./rel.jpg" in JSON', { 'devlog/data.json': '{"img":"../devlog/./rel.jpg"}' }],
    ['"/rel.jpg" joined to a folder in a script', { 'app.js': 'img.src = folder + "/rel.jpg";' }],
    ['a <base> in a <template> before the real one', { 'index.html': page('<img src="./rel.jpg">', '<template><base href="/x/"></template><base href="/devlog/">') }],
    ['a <base> in <svg> before the real one', { 'index.html': page('<svg><base href="/x/"></base></svg><img src="./rel.jpg"><base href="/devlog/">') }],
  ]) {
    const r = run({ shown: ['/devlog/rel.jpg'], out });
    assert.deepEqual(r.files.gated, [], label);
  }
});

test('fallback: a plain folder path that names another folder keeps the file public too; a name nothing public writes stays members-only', () => {
  const r = run({
    shown: ['/devlog/rel.jpg'],
    out: {
      'index.html': page('<img data-src="/other/rel.jpg"><img data-src="xdevlog/rel.jpg"><script>x = "photos/rel.jpg"</script>'),
      'other/d.json': '{"a":"/a/b/rel.jpg","b":"https://cdn.example/x/rel.jpg"}',
    },
  });
  assert.deepEqual(r.files.gated, []);
  assert.equal(kept(r)['/devlog/rel.jpg'], 'index.html names it');
  const none = run({ shown: ['/devlog/rel.jpg'], out: { 'index.html': page('<img data-src="/other/rela.jpg"><img data-src="/other/xrel.jpg">') } });
  assert.deepEqual(none.files.gated, ['/devlog/rel.jpg']);
});

// ── escapes ──────────────────────────────────────────────────────────────────────────────────────

test('cssUrls reads an unquoted url() whose hex escape ends with its space; a page and a CSS file using it keep the file public', () => {
  assert.deepEqual(cssUrls('a{b:url(../rel\\2e jpg)} c{d:url("../rel\\2e jpg")} e{f:url(../rel\\2ejpg)}'), ['../rel.jpg', '../rel.jpg', '../rel.jpg']);
  assert.deepEqual(cssUrls('a{b:url(\\FFFFFF x.jpg)}'), ['�x.jpg']);
  for (const out of [
    { [P]: page('<div style="background:url(../rel\\2e jpg)"></div>') },
    { 'devlog/css/x.css': '.a{background:url(../../devlog/rel\\2e jpg)}' },
  ]) assert.deepEqual(run({ shown: ['/devlog/rel.jpg'], out }).files.gated, []);
});

test('fallback texts: a CSS escape in an image-set string, an LF entity, a JS \\n, entities and a literal &amp; name keep their files public', () => {
  const r = run({
    shown: ['/devlog/rel.jpg', '/devlog/esc.jpg', '/devlog/lf.jpg', '/devlog/js.jpg', '/devlog/a&b.jpg', '/devlog/x&amp;y.jpg', '/devlog/ent.jpg'],
    out: {
      'css/x.css': '.a{background-image:image-set("/devlog/esc\\2e jpg" 1x)}',
      'index.html': page('<img data-src="/devlog/l&#10;f.jpg"><div data-a="/devlog/a&amp;b.jpg"></div><div data-e="&#x2F;devlog&#x2F;ent&#46;jpg"></div>'),
      'app.js': 'img.src = "/devlog/j\\ns.jpg"; other.src = "/devlog/x&amp;y.jpg";',
    },
  });
  assert.deepEqual(r.files.gated, ['/devlog/rel.jpg']);
  const k = kept(r);
  assert.equal(k['/devlog/esc.jpg'], 'css/x.css names it');
  assert.equal(k['/devlog/lf.jpg'], 'index.html names it');
  assert.equal(k['/devlog/js.jpg'], 'app.js names it');
  assert.equal(k['/devlog/a&b.jpg'], 'index.html names it');
  assert.equal(k['/devlog/x&amp;y.jpg'], 'app.js names it');
  assert.equal(k['/devlog/ent.jpg'], 'index.html names it');
});

// ── the page base ────────────────────────────────────────────────────────────────────────────────

test('addressesOf: the page base is the first HTML <base> with an href outside <template> and <svg>', () => {
  const baseOf = (html) => { const found = {}; addressesOf(html, found); return found.base; };
  assert.equal(baseOf(page('', '<template><base href="/x/"></template><base href="/devlog/">')), '/devlog/');
  assert.equal(baseOf(page('<svg><base href="/x/"></base></svg><base href="/devlog/">')), '/devlog/');
  assert.equal(baseOf(page('', '<base target="_top"><base href="/a/"><base href="/b/">')), '/a/');
  assert.equal(baseOf(page('', '<template><base href="/x/"></template>')), undefined);
});

// ── the query-string redirect table ──────────────────────────────────────────────────────────────

const TABLE = '# query-string redirects\n/?p=12 /files/guide.pdf 301\n/old.php?id=3   /files/%E6%89%8B%E5%86%8A.pdf?x=1#top   301\n';

test('query-string redirect table: each target on the Site stays public, with the redirect as its reason', () => {
  const s = site({ shown: ['/files/guide.pdf', '/files/手冊.pdf', '/files/only-members.pdf'] });
  const table = join(s.root, '_query-redirects.md');
  writeFileSync(table, TABLE);
  const r = applyMembersFiles(s.out, { publicDir: s.publicDir, contentDir: s.contentDir, site: ORIGIN, queryRedirects: table });
  assert.deepEqual(r.files.gated, ['/files/only-members.pdf']);
  assert.deepEqual(kept(r), {
    '/files/guide.pdf': '_query-redirects.md redirects a public address to it (301)',
    '/files/手冊.pdf': '_query-redirects.md redirects a public address to it (301)',
  });
});

test('query-string redirect table: the build reads it from REEF_QUERY_REDIRECTS; without it nothing changes; an unreadable one fails the build', () => {
  const saved = { [ACTIVATION]: process.env[ACTIVATION], [QUERY_REDIRECTS_INPUT]: process.env[QUERY_REDIRECTS_INPUT] };
  const build = (table) => {
    const s = site({ shown: ['/files/guide.pdf'] });
    if (table) writeFileSync(join(s.root, 'q.md'), table);
    const pass = membersFilesPass();
    pass.hooks['astro:config:done']({ config: { publicDir: pathToFileURL(s.publicDir + '/'), root: pathToFileURL(s.root + '/'), site: ORIGIN } });
    return { s, done: () => pass.hooks['astro:build:done']({ dir: pathToFileURL(s.out + '/'), logger: { info() {} } }), table: join(s.root, 'q.md') };
  };
  const listOf = (s) => JSON.parse(readFileSync(join(s.out, 'reef-verdict.json'), 'utf8'));
  try {
    process.env[ACTIVATION] = '1';
    const withTable = build(TABLE);
    process.env[QUERY_REDIRECTS_INPUT] = withTable.table;
    withTable.done();
    assert.deepEqual(listOf(withTable.s).files.gated, []);

    delete process.env[QUERY_REDIRECTS_INPUT];
    const without = build(null);
    without.done();
    assert.deepEqual(listOf(without.s).files.gated, ['/files/guide.pdf']);

    const missing = build(null);
    process.env[QUERY_REDIRECTS_INPUT] = missing.table;
    assert.throws(() => missing.done(), /query-string redirect table .* cannot be read/);
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

// ── the failure direction, by property, in places no parser reads ───────────────────────────────

const SEED = 20261203;
const CASES = 280;
const TARGET = ['devlog', 'media', 'k.jpg'];
const DECOY = '/devlog/media/other.jpg';

const entitize = (s, rnd) => {
  let t = s.replace(/[./]/g, (c) => (rnd(2) ? (c === '/' ? '&#x2F;' : '&#46;') : c));
  if (!t.includes('&#')) t = t.replace(/\.jpg/, '&#46;jpg');
  return t;
};
/** Where a spelling is written: the folder of the address it is written for, the markup, and
 *  whether a backslash is a separator there (an address read by the URL parser, not CSS). */
const FORMS = [
  { form: 'data-src', base: ['devlog', 'pub'], backslash: true, html: true, put: (s) => ({ 'devlog/pub/index.html': page(`<img data-src="${s}">`) }) },
  { form: 'image-set string in <style>', base: ['devlog', 'pub'], put: (s) => ({ 'devlog/pub/index.html': page(`<style>.h{background-image:image-set("${s}" 1x)}</style>`) }) },
  { form: 'image-set string in a CSS file', base: ['devlog', 'css'], put: (s) => ({ 'devlog/css/site.css': `.h{background-image:-webkit-image-set("${s}" 1x)}\n` }) },
  { form: 'inline script', base: ['devlog', 'pub'], backslash: true, put: (s) => ({ 'devlog/pub/index.html': page(`<script>new Image().src = ${JSON.stringify(s)};</script>`) }) },
  { form: 'SVG file in the folder', base: ['devlog', 'media'], backslash: true, put: (s) => ({ 'devlog/media/g.svg': `<svg xmlns="http://www.w3.org/2000/svg"><image href="${s.replace(/&/g, '&amp;')}"/></svg>` }) },
  { form: 'JSON file in the folder', base: ['devlog', 'media'], backslash: true, put: (s) => ({ 'devlog/media/d.json': JSON.stringify({ img: s }) }) },
  { form: 'entity in data-bg', base: ['devlog', 'pub'], entity: true, put: (s) => ({ 'devlog/pub/index.html': page(`<div data-bg="${s}"></div>`) }) },
];

function spelling(rnd, { base, backslash, html, entity }) {
  const pick = (a) => a[rnd(a.length)];
  const enc = (seg) => [...seg].map((c) => (rnd(4) === 0 ? '%' + (rnd(2) ? c.charCodeAt(0).toString(16).toUpperCase() : c.charCodeAt(0).toString(16).toLowerCase()) : c)).join('');
  const dir = TARGET.slice(0, -1);
  let common = 0;
  while (common < base.length && common < dir.length && base[common] === dir[common]) common++;
  const absolute = rnd(5) === 0;
  let segs;
  if (absolute) segs = ['', ...TARGET];
  else {
    const up = base.length - common + rnd(common + 2); // into the shared folder, or above it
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
  if (!absolute && segs[0] === '') segs.shift();
  let s = segs.map((seg) => (seg === '' ? '' : enc(seg))).join('\u0000');
  s = s.replace(/\u0000/g, () => (backslash && rnd(3) === 0 ? '\\' : html && rnd(6) === 0 ? '&#x2F;' : '/'));
  if (s.startsWith('\\\\') || s.startsWith('//') || s.startsWith('/\\') || s.startsWith('\\/')) s = '/' + s.replace(/^[\\/]+/, '');
  s += pick(['', '', '?v=2', '#top', '?a=1#b']);
  return entity ? entitize(s, rnd) : s;
}

test(`property: ${CASES} generated spellings (seed ${SEED}) in places no parser reads never leave the file members-only, and a file nothing public names always is`, () => {
  let state = SEED;
  const rnd = (k) => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 8) % k; };
  const lost = [];
  const leaks = [];
  const perForm = {};
  for (let i = 0; i < CASES; i++) {
    const f = FORMS[i % FORMS.length];
    const s = spelling(rnd, f);
    const r = run({ shown: ['/' + TARGET.join('/'), DECOY], out: f.put(s) });
    perForm[f.form] = (perForm[f.form] || 0) + 1;
    if (r.files.gated.includes('/' + TARGET.join('/'))) lost.push(`${f.form}: ${s}`);
    if (!r.files.gated.includes(DECOY)) leaks.push(`${f.form}: ${s}`);
  }
  console.log(`  · property: seed ${SEED}, ${CASES} cases, ${JSON.stringify(perForm)}, kept public ${CASES - lost.length}, decoy members-only ${CASES - leaks.length}`);
  assert.deepEqual(lost.slice(0, 10), [], `${lost.length} spellings left the file members-only`);
  assert.deepEqual(leaks.slice(0, 10), [], `${leaks.length} cases made an unnamed file public`);
});
