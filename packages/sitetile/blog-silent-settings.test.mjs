// Blog settings that silently did nothing — each one read, accepted, and rendered as nothing.
//   run: node packages/sitetile/blog-silent-settings.test.mjs   (globbed into scripts/test.sh)
//
// Four of them, found together, all the same shape: a site wrote a setting, the build was green,
// and the page either lost something or gained a link that went nowhere.
//
//   · `blog-related: true` — the documented value is a NUMBER, and `Number("true")` is NaN, so the
//     related list was empty. Its mere presence still hid "Keep reading", so the post page lost
//     BOTH lists. A non-number now means the default count (3, the keep-reading count); a number
//     still means that number; 0 / "false" / absent mean off, and off keeps "Keep reading". The post
//     sidebar's related list reads the key by the same rule (absent there keeps its historic 5).
//   · `blog-search: true` on a site with posts but no `packages: blog` — the /search route needs
//     both, the sidebar form asked for only the first, so it posted to a page that was never built.
//   · a blog mounted at the root (`blog-path: /`) — `blogBase` is '' there, so the sidebar month
//     links were `?ym=…`, relative: on a post page they resolved to the POST's own URL. The tag
//     chips' `?tag=` fallback (tagHref) had the same ''.
//   · the same '' as the post breadcrumb's blog crumb: `<a href="">`, a link to the page you are on.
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
// blog.mjs imports the model layer as `@sitetile`, an Astro build alias plain node cannot resolve —
// the same seam blog-unlisted.test.mjs teaches the resolver.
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

// ── the pure half ────────────────────────────────────────────────────────────────────────────
const count = (v) => {
  assert.equal(typeof blog.relatedCount, 'function', 'lib/blog.mjs does not export relatedCount');
  return blog.relatedCount(v === undefined ? {} : { 'blog-related': v });
};

await test('🔴 blog-related: a non-number means the default count (3), not 0', () => {
  assert.equal(count('true'), 3);
  assert.equal(count(true), 3);
  assert.equal(count('yes'), 3);
  assert.equal(count('on'), 3);
});
await test('blog-related: a number means that number, as before', () => {
  assert.equal(count('2'), 2);
  assert.equal(count(5), 5);
  assert.equal(count(' 4 '), 4);
});
await test('blog-related: absent, empty, 0 and "false" are off', () => {
  assert.equal(count(undefined), 0);
  assert.equal(count(''), 0);
  assert.equal(count('0'), 0);
  assert.equal(count(0), 0);
  assert.equal(count('false'), 0);
  assert.equal(blog.relatedCount(undefined), 0);
});

// The post SIDEBAR's related list (`blog-sidebar-related: true`) reads the same `blog-related` key.
// 🩸 It used `Number(v) || 5`, so `true` meant 5 there and 3 in the article, `0`/`"false"` meant 5,
// and a negative number was handed to slice() as a negative end (all posts but the last n).
// Now: `blog-related` set → relatedCount's answer (the article's); absent or empty → 5, the count
// this list has always used when the key is not written (the key's own opt-in is a different one).
const sidebarRelated = (v) => {
  const tagged = (i) => ({ slug: `p${i}`, title: `P${i}`, date: `2026-01-${String(10 + i)}`, tags: ['t'], categories: [] });
  const posts = [1, 2, 3, 4, 5, 6, 7].map(tagged);
  const meta = { 'blog-post-sidebar': 'right', 'blog-sidebar-related': 'true', ...(v === undefined ? {} : { 'blog-related': v }) };
  return blog.buildPostSidebar(posts, meta, posts[0]).related.length;
};
await test('🔴 post sidebar: blog-related: true means the article\'s default count (3), not 5', () => {
  assert.equal(sidebarRelated('true'), blog.RELATED_DEFAULT);
  assert.equal(sidebarRelated('yes'), blog.RELATED_DEFAULT);
});
await test('🔴 post sidebar: blog-related 0 / "false" / negative show none, as in the article', () => {
  assert.equal(sidebarRelated('0'), 0);
  assert.equal(sidebarRelated('false'), 0);
  assert.equal(sidebarRelated('-2'), 0);
});
await test('post sidebar: a number is that number; absent or empty keeps the historic 5', () => {
  assert.equal(sidebarRelated('2'), 2);
  assert.equal(sidebarRelated('4'), 4);
  assert.equal(sidebarRelated(undefined), 5);
  assert.equal(sidebarRelated(''), 5);
});

// tagHref's last fallback, the `?tag=` filter on the blog index: on a root-mounted blog blogBase is
// '', so it was a relative `?tag=x` — on a post page, a link to the post. Same fix as the month links.
await test('🔴 tagHref: a root-mounted blog\'s ?tag= link is absolute', () => {
  assert.equal(blog.tagHref({ 'blog-path': '/' }, 'shared'), '/?tag=shared');
  assert.equal(blog.tagHref({ 'blog-path': '' }, 'a b'), '/?tag=a%20b');
});
await test('tagHref: every other mount is byte-for-byte what it was', () => {
  assert.equal(blog.tagHref({}, 'shared'), '/devlog?tag=shared');
  assert.equal(blog.tagHref({ 'blog-path': '/news/' }, 'shared'), '/news?tag=shared');
  assert.equal(blog.tagHref({ 'blog-path': '/', 'blog-label-routes': 'true' }, 'shared'), '/search/label/shared/');
  assert.equal(blog.tagHref({ 'blog-path': '/', 'blog-tag-routes': 'true' }, 'shared'), '/tag/shared/');
});

// ── the build half ───────────────────────────────────────────────────────────────────────────
// Five posts sharing one tag, over three months — enough for 3 related, a keep-reading list and a
// month archive with more than one entry.
const DATES = ['2026-03-04', '2026-03-02', '2026-02-10', '2026-02-01', '2026-01-15'];
const posts = Object.fromEntries(DATES.map((d, i) =>
  [`posts/p${i + 1}.md`, `---\ntitle: Post ${i + 1}\ndate: ${d}\ntags: shared\n---\nBody text ${i + 1}.\n`]));
const home = '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\n%% sitetile: prose %%\n\nBody.\n';
const SITE = (lines) => `---\nbrand: Settings Test\nlang: en\n${lines.join('\n')}\n---\n`;
const SIDEBAR = ['blog-post-sidebar: right', 'blog-sidebar: true', 'blog-search: true', 'blog-breadcrumb: true'];
const SITES = {
  // The blog at the site root, with `blog-related: true`.
  root: { '_site.md': SITE(['packages: blog', 'blog-path: /', 'blog-related: true', ...SIDEBAR]), ...posts },
  // Posts but no `packages: blog`; `blog-related: 0`.
  nopkg: { '_site.md': SITE(['blog-related: 0', ...SIDEBAR]), 'home.md': home, ...posts },
  // The historic default mount, no `blog-related` at all.
  plain: { '_site.md': SITE(['packages: blog', ...SIDEBAR]), 'home.md': home, ...posts },
  // A number, as before.
  two: { '_site.md': SITE(['packages: blog', 'blog-related: 2']), 'home.md': home, ...posts },
};

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · blog-silent-settings END-TO-END SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
} else {
  const work = mkdtempSync(join(tmpdir(), 'tile-blog-settings-'));
  const build = (name) => {
    const irDir = join(work, name, 'ir');
    for (const [rel, body] of Object.entries(SITES[name])) {
      mkdirSync(dirname(join(irDir, rel)), { recursive: true });
      writeFileSync(join(irDir, rel), body);
    }
    const outDir = join(work, name, 'out');
    const r = spawnSync(process.execPath, [join(ENGINE, 'packages/build/cli.mjs'), irDir, outDir, '--site-url', 'https://example.com', '--engine', ENGINE], { encoding: 'utf8' });
    assert.equal(r.status, 0, `astro build failed for the ${name} fixture:\n${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
    const read = (rel) => (existsSync(join(outDir, rel)) ? readFileSync(join(outDir, rel), 'utf8') : null);
    return { read };
  };
  const built = {};
  for (const name of Object.keys(SITES)) {
    try { built[name] = build(name); } catch (e) { built[name] = e; }
  }
  const site = (name) => { if (built[name] instanceof Error) throw built[name]; return built[name]; };
  // A middle post: it has neighbours on both sides and four tag-mates.
  const postPage = (name, prefix) => {
    const html = site(name).read(`${prefix}p3/index.html`);
    assert.ok(html, `${name}: no ${prefix}p3/index.html was written`);
    return html;
  };
  const section = (html, cls) => {
    const m = new RegExp(`<section class="${cls}"[\\s\\S]*?</section>`).exec(html);
    return m ? m[0] : null;
  };
  const items = (frag) => (frag.match(/<li>/g) || []).length;
  const relatedOf = (html) => section(html, 'bl-keep-reading bl-related');
  const keepReadingOf = (html) => section(html, 'bl-keep-reading');
  const monthHrefs = (html) => [...html.matchAll(/<a href="([^"]*\?ym=[^"]*)"/g)].map((m) => m[1]);

  // item 5 ────────────────────────────────────────────────────────────────────────────────────
  await test('🔴 blog-related: true renders three related posts', () => {
    const rel = relatedOf(postPage('root', ''));
    assert.ok(rel, 'no related section on the post page');
    assert.equal(items(rel), 3);
  });
  await test('blog-related: 2 renders two, as before (and replaces keep-reading, as before)', () => {
    const html = postPage('two', 'devlog/');
    assert.equal(items(relatedOf(html) || ''), 2);
    assert.equal(keepReadingOf(html.replace(relatedOf(html), '')), null);
  });
  await test('🔴 blog-related: 0 keeps "Keep reading"', () => {
    const html = postPage('nopkg', 'devlog/');
    assert.equal(relatedOf(html), null, 'no related section when off');
    const keep = keepReadingOf(html);
    assert.ok(keep, 'the keep-reading list vanished');
    assert.equal(items(keep), 3);
  });
  await test('blog-related absent keeps "Keep reading"', () => {
    const html = postPage('plain', 'devlog/');
    assert.equal(relatedOf(html), null);
    assert.equal(items(keepReadingOf(html) || ''), 3);
  });

  // item 6 ────────────────────────────────────────────────────────────────────────────────────
  await test('🔴 blog-search without the blog package: no form posts to a /search that was never built', () => {
    assert.equal(site('nopkg').read('search/index.html'), null, 'control: /search is not built without the package');
    for (const rel of ['devlog/p3/index.html', 'devlog/index.html']) {
      const html = site('nopkg').read(rel);
      assert.ok(html, `${rel} is missing`);
      assert.doesNotMatch(html, /action="\/search"/, `${rel} has a form posting to the missing /search`);
    }
  });
  await test('blog-search with the blog package: the form is there and so is its target', () => {
    assert.ok(site('plain').read('search/index.html'), '/search was built');
    assert.match(postPage('plain', 'devlog/'), /<form class="bl-side-search"[^>]*action="\/search"/);
  });

  // item 12 ───────────────────────────────────────────────────────────────────────────────────
  await test('🔴 a root-mounted blog: the post sidebar\'s month links are absolute', () => {
    const hrefs = monthHrefs(postPage('root', ''));
    assert.ok(hrefs.length >= 3, `expected the month archive on the post page, got ${hrefs.length} links`);
    for (const h of hrefs) assert.match(h, /^\/\?ym=\d{4}-\d{2}$/, `relative month link ${h}`);
  });
  await test('a root-mounted blog: the index\'s month links are absolute too', () => {
    const hrefs = monthHrefs(site('root').read('index.html') || '');
    assert.ok(hrefs.length >= 3, 'control: the index carries the month archive');
    for (const h of hrefs) assert.match(h, /^\/\?ym=/);
  });
  await test('🔴 a root-mounted blog: no relative ?tag= link on the post page or the index', () => {
    for (const html of [postPage('root', ''), site('root').read('index.html') || '']) {
      const hrefs = [...html.matchAll(/<a [^>]*href="([^"]*\?tag=[^"]*)"/g)].map((m) => m[1]);
      for (const h of hrefs) assert.match(h, /^\/\?tag=/, `relative tag link ${h}`);
    }
    assert.ok(/href="\/\?tag=shared"/.test(postPage('root', '')), 'control: the post page carries a tag link');
  });
  await test('the default mount: month links are byte-for-byte what they were', () => {
    const hrefs = monthHrefs(postPage('plain', 'devlog/'));
    assert.ok(hrefs.length >= 3);
    for (const h of hrefs) assert.match(h, /^\/devlog\?ym=\d{4}-\d{2}$/);
  });

  // item 13 ───────────────────────────────────────────────────────────────────────────────────
  // Astro writes an empty attribute as a BARE `href`, so "no href=\"\"" alone proves nothing.
  const EMPTY_HREF = /\shref(?:=""|(?=[\s>]))/;
  const crumbs = (html) => (/<nav class="rf-breadcrumb[^"]*bl-breadcrumb"[\s\S]*?<\/nav>/.exec(html) || [null])[0];
  await test('🔴 a root-mounted blog: no empty href in the post breadcrumb', () => {
    const nav = crumbs(postPage('root', ''));
    assert.ok(nav, 'no breadcrumb on the post page');
    assert.doesNotMatch(nav, EMPTY_HREF);
    assert.match(nav, /<a href="\/">Blog<\/a>/);
  });
  await test('🔴 a root-mounted blog: no empty href anywhere on the post page', () => {
    assert.doesNotMatch(postPage('root', ''), EMPTY_HREF);
  });
  await test('the default mount: the blog crumb is /devlog, as before', () => {
    assert.match(crumbs(postPage('plain', 'devlog/')) || '', /<a href="\/devlog">Blog<\/a>/);
  });
  rmSync(work, { recursive: true, force: true });
}

console.log(`\nblog-silent-settings: ${passed} passed`);
