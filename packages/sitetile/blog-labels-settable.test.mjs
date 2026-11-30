// Blog chrome labels a site can set, with today's English text as the defaults.
//   run: node packages/sitetile/blog-labels-settable.test.mjs   (globbed into scripts/test.sh)
//   refresh the golden (only when a default is MEANT to change):
//     BLOG_LABELS_GOLDEN=write node packages/sitetile/blog-labels-settable.test.mjs
//
// The list pages and the post page printed fixed English: "RSS FEED", "Prev", "Next", the pager's
// aria-label ("Archive pages" / "<blog title> pages" / "Label pages"), the post-nav aria-label
// ("More posts") and the sidebar search form's aria-label ("Search"). A non-English site could set
// the post-nav and related labels but not these. Each is a `blog-*-label` key now.
//
// Two promises, two halves:
//   · DEFAULTS — a site that sets none of the keys renders byte-for-byte what it rendered before
//     the keys existed. Proven against a golden captured from the renderer BEFORE this change
//     (fixtures/blog-labels-default/), page by page, whole files.
//   · SET — each key, once set, replaces its text everywhere that text appears, and nothing else.
//
// The sidebar form's key is `blog-sidebar-search-label`, not `blog-search-label`: that one already
// exists and names the HEADER search overlay. Reusing it would change the sidebar of every site
// that already sets it — exactly the "existing site renders differently" this change must not do.
import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RENDERER_SUBPATH } from '../build/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);
const GOLDEN = join(HERE, 'fixtures', 'blog-labels-default');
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

const KEYS = ['blog-rss-label', 'blog-prev-label', 'blog-next-label', 'blog-pages-label', 'blog-post-nav-label', 'blog-sidebar-search-label'];

// ── the pure half ────────────────────────────────────────────────────────────────────────────
await test('🔴 lib/blog.mjs exports blogLabel and the list of label keys', () => {
  assert.equal(typeof blog.blogLabel, 'function', 'no blogLabel export');
  assert.deepEqual(blog.BLOG_LABEL_KEYS, KEYS);
});
await test('blogLabel: unset, empty or blank → the default; set → the trimmed value', () => {
  assert.equal(blog.blogLabel({}, 'blog-rss-label', 'RSS FEED'), 'RSS FEED');
  assert.equal(blog.blogLabel(undefined, 'blog-rss-label', 'RSS FEED'), 'RSS FEED');
  assert.equal(blog.blogLabel({ 'blog-rss-label': '' }, 'blog-rss-label', 'RSS FEED'), 'RSS FEED');
  assert.equal(blog.blogLabel({ 'blog-rss-label': '   ' }, 'blog-rss-label', 'RSS FEED'), 'RSS FEED');
  assert.equal(blog.blogLabel({ 'blog-rss-label': '  Feed ' }, 'blog-rss-label', 'RSS FEED'), 'Feed');
  assert.equal(blog.blogLabel({ 'blog-next-label': 2 }, 'blog-next-label', 'Next'), '2');
});

// ── the build half ───────────────────────────────────────────────────────────────────────────
// Five posts on one tag, two per page → three pages on the index, the tag archive and the label
// route, so page 2 carries both Prev and Next. The middle post has a neighbour on each side.
const DATES = ['2026-03-04', '2026-03-02', '2026-02-10', '2026-02-01', '2026-01-15'];
const posts = Object.fromEntries(DATES.map((d, i) =>
  [`posts/p${i + 1}.md`, `---\ntitle: Post ${i + 1}\ndate: ${d}\ntags: shared\n---\nBody text ${i + 1}.\n`]));
const home = '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\n%% sitetile: prose %%\n\nBody.\n';
const SITE = (lines) => `---\nbrand: Labels Test\nlang: en\n${lines.join('\n')}\n---\n`;
const BASE = ['packages: blog', 'blog-title: Field Notes', 'blog-page-size: 2', 'blog-sidebar: true',
  'blog-post-sidebar: right', 'blog-search: true', 'blog-tag-routes: true', 'blog-label-routes: true'];
const SET = {
  'blog-rss-label': 'Feed here',
  'blog-prev-label': 'Earlier page',
  'blog-next-label': 'Later page',
  'blog-pages-label': 'Page list',
  'blog-post-nav-label': 'Neighbour posts',
  'blog-sidebar-search-label': 'Find posts',
};
const SITES = {
  plain: { '_site.md': SITE(BASE), 'home.md': home, ...posts },
  set: { '_site.md': SITE([...BASE, ...Object.entries(SET).map(([k, v]) => `${k}: ${v}`)]), 'home.md': home, ...posts },
};
// Every page that carries one of the labels. Whole files are compared.
const PAGES = [
  'devlog/index.html', 'devlog/page/2/index.html',
  'tag/shared/index.html', 'tag/shared/page/2/index.html',
  'search/label/shared/index.html', 'search/label/shared/page/2/index.html',
  'devlog/p3/index.html',
];
const goldenName = (rel) => rel.replace(/\/index\.html$/, '').replace(/\//g, '__') + '.html';

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · blog-labels-settable END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-blog-labels-'));
  const build = (name) => {
    const irDir = join(work, name, 'ir');
    for (const [rel, body] of Object.entries(SITES[name])) {
      mkdirSync(dirname(join(irDir, rel)), { recursive: true });
      writeFileSync(join(irDir, rel), body);
    }
    const outDir = join(work, name, 'out');
    const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://example.com', '--engine', ENGINE], { encoding: 'utf8' });
    assert.equal(r.status, 0, `astro build failed for the ${name} fixture:\n${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
    return (rel) => (existsSync(join(outDir, rel)) ? readFileSync(join(outDir, rel), 'utf8') : null);
  };
  const built = {};
  for (const name of Object.keys(SITES)) {
    try { built[name] = build(name); } catch (e) { built[name] = e; }
  }
  const site = (name) => { if (built[name] instanceof Error) throw built[name]; return built[name]; };
  const page = (name, rel) => { const h = site(name)(rel); assert.ok(h, `${name}: ${rel} was not written`); return h; };

  if (process.env.BLOG_LABELS_GOLDEN === 'write') {
    mkdirSync(GOLDEN, { recursive: true });
    for (const rel of PAGES) writeFileSync(join(GOLDEN, goldenName(rel)), page('plain', rel));
    console.log(`  · wrote ${PAGES.length} golden pages to ${GOLDEN}`);
  }

  // Whole-file equality that names the first differing offset instead of printing two pages.
  const sameBytes = (got, want, what) => {
    if (got === want) return;
    let i = 0; while (i < got.length && got[i] === want[i]) i++;
    assert.fail(`${what}: first difference at char ${i}:\n    want: ${JSON.stringify(want.slice(Math.max(0, i - 60), i + 60))}\n    got:  ${JSON.stringify(got.slice(Math.max(0, i - 60), i + 60))}`);
  };

  // DEFAULTS ──────────────────────────────────────────────────────────────────────────────────
  for (const rel of PAGES) {
    await test(`no label keys: ${rel} is byte-identical to the golden`, () => {
      sameBytes(page('plain', rel), readFileSync(join(GOLDEN, goldenName(rel)), 'utf8'), rel);
    });
  }
  await test('the golden carries every default text (so the comparison is about these labels)', () => {
    const all = PAGES.map((rel) => readFileSync(join(GOLDEN, goldenName(rel)), 'utf8')).join('\n');
    for (const s of ['>RSS FEED</a>', '</span>Prev</a>', '>Next <span class="signet-arrow', 'aria-label="Field Notes pages"', 'aria-label="Archive pages"',
      'aria-label="Label pages"', 'aria-label="More posts"', '<form class="bl-side-search"']) {
      assert.ok(all.includes(s), `golden lacks ${s}`);
    }
  });

  // SET ───────────────────────────────────────────────────────────────────────────────────────
  const setPages = () => PAGES.map((rel) => [rel, page('set', rel)]);
  const lists = PAGES.filter((r) => !r.startsWith('devlog/p3'));
  await test('🔴 blog-rss-label replaces "RSS FEED" on every list page', () => {
    for (const rel of lists) {
      const h = page('set', rel);
      assert.match(h, /<a class="bl-rss" href="\/rss\.xml">Feed here<\/a>/, rel);
      assert.doesNotMatch(h, /RSS FEED/, rel);
    }
  });
  await test('🔴 blog-prev-label / blog-next-label replace the pager\'s Prev / Next', () => {
    for (const rel of lists.filter((r) => r.includes('/page/2'))) {
      const h = page('set', rel);
      // The Arrow renders as a <span class="signet-arrow">…</span>: Prev follows it, Next precedes it.
      assert.match(h, /class="bl-pager-link bl-pager-prev"[^>]*><span class="signet-arrow[\s\S]*?<\/svg> <\/span>Earlier page<\/a>/, `${rel} prev`);
      assert.match(h, /class="bl-pager-link bl-pager-next"[^>]*>Later page <span class="signet-arrow/, `${rel} next`);
      assert.doesNotMatch(h, /<\/span>Prev<\/a>|>Next <span class="signet-arrow/, rel);
    }
  });
  await test('🔴 blog-pages-label replaces every pager aria-label', () => {
    for (const rel of lists) {
      const h = page('set', rel);
      assert.match(h, /<nav class="bl-pager" aria-label="Page list">/, rel);
      assert.doesNotMatch(h, /aria-label="(?:Field Notes|Archive|Label) pages"/, rel);
    }
  });
  await test('🔴 blog-post-nav-label replaces the post nav\'s "More posts"', () => {
    const h = page('set', 'devlog/p3/index.html');
    assert.match(h, /<nav class="bl-post-nav" aria-label="Neighbour posts">/, 'post nav is not named by the key');
    assert.doesNotMatch(h, /aria-label="More posts"/, '"More posts" is still there');
  });
  await test('🔴 blog-sidebar-search-label names the sidebar search form on lists and the post', () => {
    for (const [rel, h] of setPages()) {
      const form = (/<form class="bl-side-search"[\s\S]*?<\/form>/.exec(h) || [null])[0];
      assert.ok(form, `${rel}: no sidebar search form`);
      assert.equal((form.match(/aria-label="Find posts"/g) || []).length, 2, `${rel}: ${form}`);
      assert.doesNotMatch(form, /aria-label="Search"/, rel);
    }
  });
  await test('setting the keys changes those labels and nothing else on the page', () => {
    // Swap each set value back to its default; what is left must equal the plain build exactly.
    const back = (rel, h) => h
      .replace(/>Feed here<\/a>/g, '>RSS FEED</a>')
      .replace(/<\/span>Earlier page<\/a>/g, '</span>Prev</a>')
      .replace(/>Later page <span class="signet-arrow/g, '>Next <span class="signet-arrow')
      .replace(/aria-label="Page list"/g, `aria-label="${rel.startsWith('devlog/') ? 'Field Notes' : rel.startsWith('tag/') ? 'Archive' : 'Label'} pages"`)
      .replace(/aria-label="Neighbour posts"/g, 'aria-label="More posts"')
      .replace(/aria-label="Find posts"/g, 'aria-label="Search"');
    for (const [rel, h] of setPages()) sameBytes(back(rel, h), page('plain', rel), `${rel} differs beyond the labels`);
  });
  rmSync(work, { recursive: true, force: true });
}

console.log(`\nblog-labels-settable: ${passed} passed`);
