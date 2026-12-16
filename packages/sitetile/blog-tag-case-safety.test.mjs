// Merging tags that differ only in letter case must never move or break a URL that worked before
// (posts, feeds, tag archives, pagers, Blogger label pages), and must never hand one tag another
// tag's archive. Each check below reads the files a real build writes.
//   run: node packages/sitetile/blog-tag-case-safety.test.mjs
//
// Companion of blog-tag-case.test.mjs (the merge itself). The rule lives in
// astro/src/lib/tag-identity.mjs; the route checks run each route's REAL getStaticPaths the same
// way that file does.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@sitetile') return { url: pathToFileURL(join(HERE, 'site-core.js')).href, shortCircuit: true };
    return next(spec, ctx);
  },
});
const blog = await import('./astro/src/lib/blog.mjs');

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.message ? e.message : e)); process.exitCode = 1; }
};

const NFD = 'café';        // "café" with a combining accent (NFD)
const NFC = NFD.normalize('NFC'); // "café" precomposed
const post = (date, tags, extra = '') => `---\ntitle: Post ${date}\npubDate: ${date}\ntags: [${tags.join(', ')}]\n${extra}---\n\nBody.\n`;

// ── route level: the same getStaticPaths the build runs (see blog-tag-case.test.mjs) ──
function loadRoute(route) {
  const source = readFileSync(new URL(`./astro/src/pages/${route}`, import.meta.url), 'utf8');
  const imports = source.match(/import \{ ([^}]+) \} from '[^']+\/lib\/blog\.mjs';/);
  const generator = source.match(/export (function getStaticPaths\(\) \{[\s\S]*?\n\})\n\nconst /);
  assert.ok(imports && generator, `cannot extract path generator: ${route}`);
  return new Function('blog', 'glob',
    `const { ${imports[1]} } = blog; return (${generator[1].replaceAll('import.meta.glob', 'glob')})();`);
}
const run = (route, meta, base) => {
  const site = `---\n${Object.entries(meta).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n`;
  const glob = (pattern) => {
    if (pattern.endsWith('blog/*/*.md')) return {};
    if (pattern.endsWith('blog/*.md')) return base;
    if (/content\/\*\*?\/?\*?\.md$/.test(pattern)) return { '/s/content/_site.md': site };
    throw new Error(`unexpected glob: ${pattern}`);
  };
  return loadRoute(route)(blog, glob);
};

await test('🔴 News=Updates | Alerts=updates: both tags keep the archives they had, and the build says why', () => {
  const meta = { lang: 'en', 'blog-tag-routes': 'true', 'blog-page-size': '1', 'blog-tag-slugs': 'News=Updates | Alerts=updates' };
  const base = { '/s/blog/a.md': post('2024-01-01', ['News']), '/s/blog/b.md': post('2024-01-02', ['Alerts']) };
  const warn = console.warn; const said = [];
  console.warn = (m) => said.push(String(m));
  let paths;
  try { paths = run('tag/[slug]/index.astro', meta, base); } finally { console.warn = warn; }
  assert.deepEqual(paths.map((p) => [p.params.slug, p.props.tag, !!p.props.forward]).sort(),
    [['Updates', 'News', false], ['updates', 'Alerts', false]]);
  assert.ok(said.some((m) => m.includes('"News"') && m.includes('"Updates"')), `no diagnostic: ${JSON.stringify(said)}`);
});

// ── end to end ──
const page = (fm, heading) => `---\n${fm}\n---\n\n## ${heading}\n%% sitetile: prose %%\n\nBody.\n`;
const home = page('sitetile-page: home\ntitle: Home', 'Home');
const SITE_A = [
  'brand: Tag Safety Test', 'lang: en', 'packages: blog', 'blog-path: /blog',
  'locales: en, fr-FR',
  'blog-tag-routes: true', 'blog-label-routes: true', 'blog-category-routes: true', 'blog-search: true',
  'blog-page-size: 1', 'blog-url-pattern: /posts/%category%/%postname%/',
  'blog-tag-slugs: Alerts=updates | Test=Personal',
].join('\n');
const IR_A = {
  '_site.md': `---\n${SITE_A}\n---\n`,
  'home.md': home,
  // macOS twice, macos once (finding: a vote must not move a post URL; old pager bounds)
  'posts/one.md': post('2026-01-01', ['macOS']),
  'posts/two.md': post('2026-01-02', ['macOS']),
  'posts/three.md': post('2026-01-03', ['macos']),
  // NFD-only spelling (it must stay a real page, never a forward to itself)
  'posts/four.md': post('2026-02-01', ['misc', NFD]),
  'posts/five.md': post('2026-02-02', ['misc', NFD]),
  // an explicit mapping onto another tag's lowercase slug
  'posts/six.md': post('2026-03-01', ['misc', 'Updates']),
  'posts/seven.md': post('2026-03-02', ['misc', 'Alerts']),
  // reserved URL characters
  'posts/eight.md': post('2026-04-01', ['misc', 'C#']),
  'posts/nine.md': post('2026-04-02', ['misc', 'c#']),
  'posts/ten.md': post('2026-04-03', ['misc', 'Why?']),
  'posts/eleven.md': post('2026-04-04', ['misc', 'why?']),
  // a category named like an explicitly mapped tag
  'posts/twelve.md': post('2026-05-01', ['test'], 'categories: [test]\n'),
  'posts/thirteen.md': post('2026-05-02', ['Test'], 'categories: [other]\n'),
  'posts/fourteen.md': post('2026-05-03', ['test'], 'categories: [other]\n'),
  // equal dates: a-blue comes first in the blog's own order
  'posts/a-blue.md': post('2026-06-01', ['misc', 'Blue']),
  'posts/b-blue.md': post('2026-06-01', ['misc', 'BLUE']),
  // a locale mixing the NFC and NFD spellings of one lowercase tag
  'posts/fr-fr/four.md': post('2026-02-01', ['misc', NFC]),
  'posts/fr-fr/five.md': post('2026-02-02', ['misc', NFD]),
};
const SITE_B = ['brand: Tag Base Test', 'lang: en', 'packages: blog', 'blog-path: /blog',
  'blog-tag-routes: true', 'blog-tag-base: /tags', 'blog-page-size: 1'].join('\n');
const IR_B = {
  '_site.md': `---\n${SITE_B}\n---\n`,
  'home.md': home,
  'posts/one.md': post('2026-01-01', ['macOS']),
  'posts/two.md': post('2026-01-02', ['macOS']),
  'posts/three.md': post('2026-01-03', ['macos']),
};

function build(ir) {
  const work = mkdtempSync(join(tmpdir(), 'tile-tag-safety-'));
  const irDir = join(work, 'ir');
  for (const [rel, body] of Object.entries(ir)) {
    mkdirSync(dirname(join(irDir, rel)), { recursive: true });
    writeFileSync(join(irDir, rel), body);
  }
  const outDir = join(work, 'out');
  const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://example.com', '--engine', ENGINE], { encoding: 'utf8' });
  const read = (rel) => (existsSync(join(outDir, rel)) ? readFileSync(join(outDir, rel), 'utf8') : null);
  return { r, outDir, read, log: `${r.stdout}\n${r.stderr}` };
}
const REFRESH = /http-equiv="refresh" content="0;url=([^"]*)"/;
const refreshOf = (html) => (html && (REFRESH.exec(html) || [])[1]) ?? null;
function htmlFiles(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) htmlFiles(join(dir, e.name), out);
    else if (e.name.endsWith('.html')) out.push(join(dir, e.name));
  }
  return out;
}
// A real archive page: written, not a forward.
const realPage = (read, rel) => {
  const html = read(rel);
  assert.ok(html, `${rel} was not written`);
  assert.equal(refreshOf(html), null, `${rel} is a forward, not a page`);
  return html;
};
const forwardTo = (read, rel) => {
  const html = read(rel);
  assert.ok(html, `${rel} was not written`);
  return refreshOf(html);
};

// A minimal DOM: enough for the blog's own client scripts (a tree of elements with class names,
// datasets, text and styles).
function fakeDom() {
  class El {
    constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.style = {}; this.className = ''; this._text = ''; this.attrs = {}; this.parentNode = null; this.hidden = false; this.href = ''; }
    get classList() {
      const el = this;
      return {
        contains: (c) => el.className.split(/\s+/).includes(c),
        toggle: (c, on) => { const s = new Set(el.className.split(/\s+/).filter(Boolean)); if (on ?? !s.has(c)) s.add(c); else s.delete(c); el.className = [...s].join(' '); },
      };
    }
    appendChild(c) {
      if (c && c.isFragment) { for (const k of c.children) this.appendChild(k); c.children = []; return c; }
      c.parentNode = this; this.children.push(c); return c;
    }
    insertBefore(c, ref) { c.parentNode = this; const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, c); return c; }
    set textContent(v) { this.children = []; this._text = String(v); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener() {}
    all() { return this.children.flatMap((c) => (c instanceof El ? [c, ...c.all()] : [])); }
    querySelectorAll(sel) {
      const m = /^\.([\w-]+)$/.exec(sel);
      if (m) return this.all().filter((e) => e.classList.contains(m[1]));
      const d = /^\[data-([\w-]+)\]$/.exec(sel);
      if (d) return this.all().filter((e) => d[1].replace(/-(\w)/g, (_, x) => x.toUpperCase()) in e.dataset);
      return [];
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }
  const root = new El('html');
  const document = {
    createElement: (t) => new El(t),
    createTextNode: (s) => ({ textContent: String(s) }),
    createDocumentFragment: () => Object.assign(new El('#fragment'), { isFragment: true }),
    querySelector: (s) => root.querySelector(s),
    querySelectorAll: (s) => root.querySelectorAll(s),
  };
  const el = (tag, cls, parent = root, dataset = {}) => { const e = new El(tag); e.className = cls; Object.assign(e.dataset, dataset); parent.appendChild(e); return e; };
  return { root, document, el };
}
const tick = () => new Promise((res) => setTimeout(res, 0));

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · blog-tag-case-safety END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const A = build(IR_A);
  const { read } = A;
  await test('build A: the fixture builds', () => {
    assert.equal(A.r.status, 0, `astro build failed:\n${A.log.slice(-2000)}`);
  });

  // P1 — an NFC/NFD alias must not replace the archive with a self-redirect
  await test('🔴 an NFD-only tag keeps a real archive and pager at its NFC directory, and its Blogger label page', () => {
    const html = realPage(read, `tag/${NFC}/index.html`);
    assert.ok(html.includes('Post 2026-02-02'), 'page 1 lists the newest café post');
    realPage(read, `tag/${NFC}/page/2/index.html`);
    realPage(read, `search/label/${NFC}/index.html`);
    realPage(read, `fr-fr/tag/${NFC}/index.html`);
    realPage(read, `fr-fr/tag/${NFC}/page/2/index.html`);
    assert.doesNotMatch(A.log, /duplicate|Could not render/i, 'Astro reported colliding paths');
    assert.match(read('sitemap.xml') || '', /<loc>https:\/\/example\.com\/tag\/caf%C3%A9\/<\/loc>/);
  });

  // P1 — a display change must not move a published post URL or its feed entry
  await test('🔴 %category% expands from the post\'s own first tag as written: /posts/macos/three/ stays', () => {
    realPage(read, 'posts/macos/three/index.html');
    assert.equal(read('posts/macOS/three/index.html'), null, 'the post moved to the majority spelling');
    const feeds = htmlFiles(A.outDir).length && readdirSync(A.outDir, { recursive: true }).filter((f) => /\.xml$/.test(f) && !/sitemap/.test(f));
    const feedText = feeds.map((f) => readFileSync(join(A.outDir, f), 'utf8')).join('\n');
    assert.ok(feeds.length, 'no feed was written');
    assert.match(feedText, /\/posts\/macos\/three\//, 'the feed link and GUID kept the old URL');
    assert.doesNotMatch(feedText, /\/posts\/macOS\/three\//);
    assert.match(read('sitemap.xml') || '', /\/posts\/macos\/three\//);
  });

  // P1 — lowercasing must not give one tag another tag's archive
  await test('🔴 Alerts=updates keeps /tag/updates/ for Alerts and /tag/Updates/ for Updates, both real pages', () => {
    const alerts = realPage(read, 'tag/updates/index.html');
    assert.match(alerts, />Alerts</);
    assert.ok(alerts.includes('Post 2026-03-02') && !alerts.includes('Post 2026-03-01'), 'the Alerts archive lists the Alerts post only');
    const updates = realPage(read, 'tag/Updates/index.html');
    assert.match(updates, />Updates</);
    assert.ok(updates.includes('Post 2026-03-01'), 'the Updates archive lists the Updates post');
    assert.match(A.log, /\[sitetile\] tag archive: the tag "Updates" keeps the slug "Updates"/, 'the build explains why');
  });

  // P1 — reserved characters in redirect targets, chips and the sitemap
  await test('🔴 C# and Why?: real pages at tag/c%23/ and tag/why%3F/; forwards, chips and sitemap name those files', () => {
    assert.match(realPage(read, 'tag/c%23/index.html'), />C#</);
    assert.equal(forwardTo(read, 'tag/C%23/index.html'), '/tag/c%2523/');
    realPage(read, 'tag/why%3F/index.html');
    assert.equal(forwardTo(read, 'tag/Why%3F/index.html'), '/tag/why%253F/');
    const sitemap = read('sitemap.xml') || '';
    assert.match(sitemap, /<loc>https:\/\/example\.com\/tag\/c%2523\/<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/example\.com\/tag\/why%253F\/<\/loc>/);
    const chips = htmlFiles(A.outDir).map((f) => readFileSync(f, 'utf8')).join('\n');
    assert.match(chips, /class="bl-tag" href="\/tag\/c%2523\/"/);
    assert.doesNotMatch(chips, /href="\/tag\/c#\/"/);
  });

  // P2 — a category must not capture an explicitly mapped tag's chips
  await test('🔴 Test=Personal: every chip of the tag links its own three-post archive, never /category/test/', () => {
    const all = htmlFiles(A.outDir).map((f) => readFileSync(f, 'utf8')).join('\n');
    assert.doesNotMatch(all, /class="bl-tag" href="\/category\/test\/"/);
    assert.match(all, /class="bl-tag" href="\/tag\/Personal\/"/);
    for (const rel of ['tag/Personal/index.html', 'tag/Personal/page/2/index.html', 'tag/Personal/page/3/index.html']) realPage(read, rel);
  });

  // P2 — equal-date ties keep the blog's own order
  await test('🔴 equal dates: Blue (first in blog order) wins the tie over BLUE', () => {
    const html = realPage(read, 'tag/blue/index.html');
    assert.match(html, />Blue</);
    assert.doesNotMatch(html, />BLUE</);
  });

  // P3 — pager forwards stop where the old archive's pager stopped
  await test('🔴 old pager forwards exist only for pages the old archive had', () => {
    assert.equal(forwardTo(read, 'tag/macOS/page/2/index.html'), '/tag/macos/page/2/', 'macOS had two posts');
    assert.equal(read('tag/macOS/page/3/index.html'), null, 'macOS never had a page 3');
    assert.equal(read('tag/C%23/page/2/index.html'), null, 'C# never had a page 2');
    assert.equal(read('search/label/macos/page/2/index.html'), null, 'the macos label never had a page 2');
    assert.equal(forwardTo(read, 'search/label/macos/index.html'), '/search/label/macOS/');
  });

  // P2 — old ?tag= links: the heading shows the merged spelling; the label month filter keeps the tag
  await test('🔴 ?tag=macos on the blog index: the built script heads the result #macOS', async () => {
    const dir = join(A.outDir, '_astro');
    const file = readdirSync(dir).find((f) => f.endsWith('.js') && readFileSync(join(dir, f), 'utf8').includes('bl-filter-head'));
    assert.ok(file, 'no built script carries the blog archive filter');
    const rows = JSON.parse(read('search-index.json') || '[]');
    assert.ok(rows.length, 'search-index.json is empty');
    const { document, el, root } = fakeDom();
    const main = el('main', 'bl-main');
    el('ul', 'bl-list', main);
    Object.assign(globalThis, {
      document, location: { pathname: '/blog/', search: '?tag=macos' },
      fetch: async () => ({ ok: true, json: async () => rows }),
    });
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    await import(pathToFileURL(join(dir, file)).href + '?t=' + Date.now());
    for (let i = 0; i < 5; i++) await tick();
    const label = root.querySelector('.bl-filter-label');
    assert.ok(label, 'no filter heading was rendered');
    assert.equal(label.textContent, '#macOS');
    assert.equal(root.querySelectorAll('.bl-entry').length, 3);
  });
  await test('🔴 ?ym=…&tag=macos on a label page: the built month filter keeps the tag constraint', () => {
    const html = read('search/label/macOS/index.html') || '';
    const script = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes("params.get('ym')"));
    assert.ok(script, 'the label page carries no month filter');
    const { document, el } = fakeDom();
    const pills = el('div', '', undefined, { tagFilter: '' });
    el('button', 'bl-filter-pill', pills, { tag: 'macOS' });
    el('button', 'bl-filter-pill', pills, { tag: 'misc' });
    const mine = el('li', 'bl-entry', undefined, { tags: 'macOS', ym: '2026-01' });
    const other = el('li', 'bl-entry', undefined, { tags: 'misc', ym: '2026-01' });
    vm.runInNewContext(script, { document, location: { pathname: '/search/label/macOS/', search: '?ym=2026-01&tag=macos' }, URLSearchParams });
    assert.equal(mine.style.display, '');
    assert.equal(other.style.display, 'none', 'the month filter dropped the tag constraint for the old spelling');
  });

  // P1 — a custom tag base: old working URLs must land on files that exist
  const B = build(IR_B);
  await test('build B (blog-tag-base: /tags): the fixture builds', () => {
    assert.equal(B.r.status, 0, `astro build failed:\n${B.log.slice(-2000)}`);
  });
  await test('🔴 custom base: /tag/macOS/ and its page 2 forward to the archive files that were really written', () => {
    const to = forwardTo(B.read, 'tag/macOS/index.html');
    assert.equal(to, '/tag/macos/');
    realPage(B.read, 'tag/macos/index.html');
    const to2 = forwardTo(B.read, 'tag/macOS/page/2/index.html');
    assert.equal(to2, '/tag/macos/page/2/');
    realPage(B.read, 'tag/macos/page/2/index.html');
  });
}

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
