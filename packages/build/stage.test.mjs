// stageSite — what lands in the renderer, and that the renderer is always handed back.

import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collectPages } from './mkpages.mjs';
import { safePagePath, stageSite, themeNameFromPages, listStaged, STASH_PREFIX, LOCK_NAME } from './stage.mjs';

const IR = fileURLToPath(new URL('./fixtures/ir', import.meta.url));
const THEME = fileURLToPath(new URL('./fixtures/theme.css', import.meta.url));
const STAGE = fileURLToPath(new URL('./stage.mjs', import.meta.url));

// ── a renderer to stage into: the shipped shape, not the real one ────────────────────────────────
// The point of these tests is that the four example directories come back exactly as they were, so
// each file below carries a distinct body and the assertions read them, not just their names.
const DEMO = {
  'content/demo.md': '---\nsitetile-page: demo\n---\nthe renderer\'s own example page\n',
  'content/zh-tw/demo.md': '---\nsitetile-page: demo\n---\n渲染器自己的範例\n',
  'blog/a-demo-post.md': '---\ntitle: "A demo post"\n---\nthe renderer\'s own post\n',
  'pagetile/a-demo.book.md': '---\ntitle: "A demo book"\n---\nthe renderer\'s own book\n',
  'public/_redirects': '/feed /rss.xml 301\n',
  'public/img/mark.svg': '<svg/>\n',
  'src/themes/README.md': 'the baseline skin lives elsewhere; site themes are staged in and removed\n',
};

function makeRenderer(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tile-build-renderer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'package.json'), '{ "name": "@tile/sitetile-astro-stub", "type": "module" }\n');
  for (const [rel, body] of Object.entries(DEMO)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}

const snapshot = async (dir) => {
  const files = await listStaged(dir);
  return Object.fromEntries(files.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
};
const noStashLeft = (dir) => assert.deepEqual(
  readdirSync(dir).filter((n) => n.startsWith(STASH_PREFIX) || n === LOCK_NAME), [],
  'a stash or a lock survived — the renderer is not back to how it was found',
);

// ── sanitisation ────────────────────────────────────────────────────────────────────────────────
// THE canonical rule for this package, transcribed from the shell that has been doing this in
// production. See README §"Four sanitisers, one rule".
test('safePagePath: the rules, one case each', () => {
  const cases = {
    'home': 'home',
    'legal/terms': 'legal/terms',
    'our team & friends': 'our-team---friends',
    'zh-tw/關於': 'zh-tw/關於',                 // Unicode letters are URLs on real sites
    'zh-tw': 'zh-tw',                            // a dash is legal and is not touched
    'a_b': 'a_b',
    'page.html': 'page-html',                    // a dot is not a filename separator here
    '../../etc/passwd': '--/--/etc/passwd',      // traversal collapses to literal dashes
    '/leading/slash': 'leading/slash',           // empty segments are dropped…
    'double//slash': 'double/slash',
    'trailing/': 'trailing',
    '': 'home',                                  // …and a path that sanitises away becomes home
    '/': 'home',
    '...': '---',                                // a segment that is ALL punctuation survives as dashes
    'a b/c d': 'a-b/c-d',
    '2026': '2026',
  };
  for (const [input, want] of Object.entries(cases)) {
    assert.equal(safePagePath(input), want, `safePagePath(${JSON.stringify(input)})`);
  }
});

test('safePagePath is exactly the two implementations it replaces', () => {
  // Transcribed verbatim from the two places this logic used to live. The shell orchestrator's
  // (canonical) and the ejected builder's differ only in how they spell "nothing left → home", so
  // this is a proof of equivalence rather than a choice between behaviours — the difference in the
  // README is about WHAT each one is given, not about what it computes.
  const fromShellOrchestrator = (p) => {
    const segs = p.split('/').map((s) => s.replace(/[^\p{L}\p{N}_-]/gu, '-')).filter(Boolean);
    return segs.length ? segs.join('/') : 'home';
  };
  const fromEjectedBuilder = (p) =>
    p.split('/').map((s) => s.replace(/[^\p{L}\p{N}_-]/gu, '-')).filter(Boolean).join('/') || 'home';

  const corpus = ['home', '', '/', '//', 'a', 'a/b', '../x', '.', '..', '...', 'a b', 'a&b', 'zh-tw/關於',
    'ja-jp/はじめに', '한글/소개', 'legal/terms', 'x/', '/x', 'x//y', 'MiXeD/CaSe', '_site', '-', '_',
    'emoji-🎏-page', 'page.html', 'a\\b', 'a\tb', '2026/01/note'];
  for (const p of corpus) {
    assert.equal(fromShellOrchestrator(p), fromEjectedBuilder(p), `the two originals disagree on ${JSON.stringify(p)}`);
    assert.equal(safePagePath(p), fromShellOrchestrator(p), `this package disagrees on ${JSON.stringify(p)}`);
  }
});

// 🩸 THE CENSUS SAID THREE AND THERE ARE FOUR. The same shell that owns the canonical filename rule
// carries a `publicPath` built from the same segment expression with a different tail, and it
// computes the page's public URL. Nothing was checking that the two stay in step — and once
// safePagePath lives in a public repo and evolves on its own, the day they diverge is the day the
// storefront's links point at pages that do not exist, with neither side going red.
//
// They cannot diverge by accident, because the route is a FUNCTION of the filename rather than a
// second opinion about it, and that is what this proves. See README §"Four sanitisers, one rule".
test('the route rule is downstream of safePagePath, not a fourth opinion', () => {
  // Transcribed verbatim from the shell that computes storefront URLs.
  const publicPath = (input) => {
    const segments = String(input).split('/').map((segment) => segment.replace(/[^\p{L}\p{N}_-]/gu, '-')).filter(Boolean);
    return segments.length === 1 && segments[0] === 'home' ? '/' : '/' + segments.join('/');
  };
  const routeOf = (safe) => (safe === 'home' ? '/' : `/${safe}`);

  const corpus = ['home', '', '/', '//', 'a', 'a/b', '../x', '.', '..', '...', 'a b', 'a&b', 'zh-tw/關於',
    'ja-jp/はじめに', '한글/소개', 'legal/terms', 'x/', '/x', 'x//y', 'MiXeD/CaSe', '_site', '-', '_',
    'emoji-🎏-page', 'page.html', 'a\\b', 'a\tb', '2026/01/note', 'home/home', 'a/home', 'our team & friends'];
  for (const p of corpus) {
    assert.equal(publicPath(p), routeOf(safePagePath(p)),
      `the route and the filename disagree on ${JSON.stringify(p)} — a link to a page that is not there`);
  }
});

// ── theme name ──────────────────────────────────────────────────────────────────────────────────
test('themeNameFromPages reads the first page that declares one', () => {
  assert.equal(themeNameFromPages(collectPages(IR)), 'paperkite');
  assert.equal(themeNameFromPages([{ path: 'home', markdown: '---\ntitle: x\n---\n' }]), '');
  // A `theme:` whose value is not one bare word yields nothing rather than half a word.
  assert.equal(themeNameFromPages([{ path: 'home', markdown: 'theme: two words\n' }]), '');
});

// ── staging ─────────────────────────────────────────────────────────────────────────────────────
test('stageSite writes the site into the renderer, then hands the renderer back', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const assetsDir = mkdtempSync(join(tmpdir(), 'tile-build-assets-'));
  t.after(() => rmSync(assetsDir, { recursive: true, force: true }));
  mkdirSync(join(assetsDir, 'img'), { recursive: true });
  writeFileSync(join(assetsDir, 'img/kite.svg'), '<svg id="kite"/>\n');
  writeFileSync(join(assetsDir, '_redirects'), '/old /new 301\n');

  const pages = collectPages(IR);
  const { restore, pageCount, themeName } = await stageSite({
    astroDir, pages, themeFile: THEME, assetsDir, blogDir: join(IR, 'posts'),
  });
  assert.equal(pageCount, 7);
  assert.equal(themeName, 'paperkite');

  const content = await listStaged(join(astroDir, 'content'));
  assert.deepEqual(content, [
    '_site.md', 'home.md', 'ja-jp.md', 'legal/terms.md',
    'our-team---friends.md', 'zh-tw.md', 'zh-tw/關於.md',
  ]);
  assert.equal(existsSync(join(astroDir, 'content/demo.md')), false,
    "the renderer's own example pages must not build into this site");
  assert.equal(readFileSync(join(astroDir, 'content/home.md'), 'utf8'),
    readFileSync(join(IR, 'home.md'), 'utf8'), 'a page is copied byte for byte');

  // blog/ is EMPTIED and then filled from the site's own posts — the renderer's demo post is gone.
  assert.deepEqual(await listStaged(join(astroDir, 'blog')), ['a-first-flight.md']);
  // pagetile/ is emptied even though this site has no book at all.
  assert.deepEqual(await listStaged(join(astroDir, 'pagetile')), []);

  // public/ is an OVERLAY: the renderer's own files stay unless the site names the same path.
  assert.equal(readFileSync(join(astroDir, 'public/img/mark.svg'), 'utf8'), '<svg/>\n');
  assert.equal(readFileSync(join(astroDir, 'public/img/kite.svg'), 'utf8'), '<svg id="kite"/>\n');
  assert.equal(readFileSync(join(astroDir, 'public/_redirects'), 'utf8'), '/old /new 301\n',
    'a file-level replace: the site wins its own paths, and merging is a deployment concern');

  assert.equal(readFileSync(join(astroDir, 'src/themes/paperkite.css'), 'utf8'),
    readFileSync(THEME, 'utf8'), "staged under the name the site's IR asks for");

  await restore();
  assert.deepEqual(await snapshot(astroDir), before, 'the renderer is not byte-identical to how it was found');
  noStashLeft(astroDir);
  await restore();   // idempotent: a caller that also has a finally block must not be punished
  assert.deepEqual(await snapshot(astroDir), before);
});

test('a site with no posts, no assets and no theme still empties blog/ and pagetile/', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const { restore } = await stageSite({
    astroDir, pages: [{ path: 'home', markdown: '# only page\n' }],
  });
  assert.deepEqual(await listStaged(join(astroDir, 'blog')), []);
  assert.deepEqual(await listStaged(join(astroDir, 'pagetile')), []);
  assert.deepEqual(await listStaged(join(astroDir, 'public')), ['_redirects', 'img/mark.svg'],
    'public/ is untouched when the site brings no media');
  await restore();
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);
});

// ── two pages, one filename ─────────────────────────────────────────────────────────────────────
// 🩸 The rule above is proved EQUIVALENT to the two it replaces and proved to stop traversal, and
// neither of those is the same question as whether it is INJECTIVE. It is not. Measured 2026-09-07:
// the two paths below produced one file, `pageCount` reported 2, the CLI printed `✓ 2 page(s) →`
// and the surviving page was whichever sorted last. A page disappearing in silence is the one
// outcome a site owner rebuilding their own site cannot debug.
test('two page paths that sanitise to one filename are refused, both named', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const pages = [
    { path: 'our team & friends', markdown: 'PAGE A\n' },
    { path: 'our-team---friends', markdown: 'PAGE B — a different page entirely\n' },
  ];
  await assert.rejects(() => stageSite({ astroDir, pages }), (err) => {
    assert.match(err.message, /both sanitise to content\/our-team---friends\.md/);
    assert.match(err.message, /"our team & friends"/, 'the first source path is not named');
    assert.match(err.message, /"our-team---friends"/, 'the second source path is not named');
    return true;
  });
  assert.deepEqual(await snapshot(astroDir), before, 'the refusal must still hand the renderer back');
  noStashLeft(astroDir);

  // The other collisions measured in the same corpus, so the refusal is not one hard-coded pair.
  for (const pair of [['a b', 'a.b'], ['a&b', 'a+b'], ['', 'home'], ['/etc/passwd', '//etc//passwd']]) {
    await assert.rejects(
      () => stageSite({ astroDir, pages: pair.map((path) => ({ path, markdown: 'x\n' })) }),
      /two pages become the same file/,
      `${JSON.stringify(pair)} collide and were not refused`,
    );
  }
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);
});

// 🩸 …and the refusal above asked the wrong question. It asked whether two paths sanitise to the
// same STRING; the thing that loses a page is whether they become the same FILE. `About` and
// `about` are two strings and one file on APFS and on NTFS. Measured 2026-09-07 with exactly this
// payload: `pageCount` 2, `content/` holding a single `About.md`, and its body the SECOND page's —
// the first page gone, the filename the first page's, exit 0, nothing printed. Word for word the
// shape the case above exists to stop.
//
// 🔴 The assertions below are host-independent ON PURPOSE. Nothing here creates the two files and
// looks at what survived — that would pass on ext4 by not reproducing anything. The refusal is a
// property of the input, so it is measured as one, and this case is the same red on every host.
test('page paths that differ only in case, or in Unicode form, are refused too', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);

  const pairs = [
    ['About', 'about'],                       // the measured one
    ['Legal/Terms', 'legal/terms'],           // …and nested, where content/ holds one Legal/Terms.md
    ['ZH-TW/關於', 'zh-tw/關於'],              // case-folding is not an ASCII-only rule
    ['한글', '한글'.normalize('NFD')],          // …and NFC: jamo survive sanitising and then compose
  ];
  for (const [a, b] of pairs) {
    assert.notEqual(safePagePath(a), safePagePath(b),
      `${JSON.stringify([a, b])} already collide as strings — this case is not testing the fold`);
    await assert.rejects(
      () => stageSite({ astroDir, pages: [{ path: a, markdown: 'PAGE A\n' }, { path: b, markdown: 'PAGE B\n' }] }),
      (err) => {
        assert.match(err.message, /two pages become the same file/);
        assert.match(err.message, /ONE file on a case-insensitive or normalising filesystem/,
          'the refusal does not say WHY these two are one file');
        assert.match(err.message, new RegExp(`content/${safePagePath(a)}\\.md`), 'the first filename is not named');
        assert.match(err.message, new RegExp(`content/${safePagePath(b)}\\.md`), 'the second filename is not named');
        return true;
      },
      `${JSON.stringify([a, b])} become one file and were not refused`,
    );
  }

  assert.deepEqual(await snapshot(astroDir), before, 'the refusal must still hand the renderer back');
  noStashLeft(astroDir);

  // …and the fold does not swallow two pages that really are two files: `a` and `b` still stage.
  const { restore } = await stageSite({
    astroDir, pages: [{ path: 'About', markdown: 'A\n' }, { path: 'contact', markdown: 'B\n' }],
  });
  assert.deepEqual(await listStaged(join(astroDir, 'content')), ['About.md', 'contact.md']);
  await restore();
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);
});

// ── one build at a time ─────────────────────────────────────────────────────────────────────────
// 🩸 Two concurrent stageSites did not merely mix two sites' content: the second stashed what the
// first had staged, and the renderer's own content/ was gone for good afterwards — measured
// 2026-09-07, in one process and across two, with nothing printed either time.
test('a second build is refused while the first is holding the renderer', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const { restore } = await stageSite({ astroDir, pages: [{ path: 'home', markdown: '# site A\n' }] });

  await assert.rejects(
    () => stageSite({ astroDir, pages: [{ path: 'home', markdown: '# site B\n' }] }),
    /another build is already using this renderer/,
  );
  assert.equal(readFileSync(join(astroDir, 'content/home.md'), 'utf8'), '# site A\n',
    "the refused build still reached in and staged over the first one's page");

  await restore();
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);

  // …and the renderer is free again, not locked out for good.
  const second = await stageSite({ astroDir, pages: [{ path: 'home', markdown: '# site B\n' }] });
  await second.restore();
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);
});

// 🩸 `restored = true` used to be the FIRST statement of restore(), so a restore that threw part
// way marked itself finished and every later call returned having done nothing. The renderer could
// then never be put back, and the contract "if stageSite throws, it has already restored" was false
// on the one path that needed it. Nothing removable inside a directory you cannot write is how that
// mid-flight failure is reproduced here.
test('a restore that fails part way can be retried', async (t) => {
  if (process.getuid?.() === 0) return;   // root may unlink in a directory it cannot write
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const { restore } = await stageSite({ astroDir, pages: [{ path: 'home', markdown: '# a site\n' }] });

  t.after(() => { try { chmodSync(astroDir, 0o700); } catch { /* already back */ } });
  chmodSync(astroDir, 0o500);
  await assert.rejects(() => restore(), /EACCES|EPERM/);

  chmodSync(astroDir, 0o700);
  await restore();   // used to return immediately, leaving the renderer holding the other site
  assert.deepEqual(await snapshot(astroDir), before, 'the second restore did not finish the job');
  noStashLeft(astroDir);
});

// 🩸 …AND A FLAG SET AT THE END SERIALISES NOTHING. Two restores in flight both saw `restored ===
// false` and both ran the whole body, so the second renamed a directory the first had already
// moved: measured 2026-09-07, 2 concurrent calls → 1 rejected ENOENT, 3 → 2 rejected. That
// arrangement is the DOCUMENTED one — the README hands a consumer `finally { await restore() }`
// alongside a `signal`, and a signal landing in the restore window fires both at once. What a
// person then saw was a bare `ENOENT: rename '<stash>/public' -> '<astro>/public'`, naming the one
// directory that HAD come back while `blog/` and `pagetile/` stayed in the stash unmentioned.
test('restores in flight at the same time are ONE restore, not a race and an ENOENT', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);

  for (const n of [2, 3, 8]) {
    const { restore } = await stageSite({ astroDir, pages: [{ path: 'home', markdown: '# a site\n' }] });
    const settled = await Promise.allSettled(Array.from({ length: n }, () => restore()));
    const failed = settled.filter((s) => s.status === 'rejected');
    assert.deepEqual(failed.map((f) => f.reason.message), [],
      `${n} restores in flight and ${failed.length} of them lost a race`);
    assert.deepEqual(await snapshot(astroDir), before, `the renderer did not survive ${n} concurrent restores`);
    noStashLeft(astroDir);

    // …and a later one, after they have all finished, is still free.
    await restore();
    assert.deepEqual(await snapshot(astroDir), before);
  }

  // Staggered rather than simultaneous: a second call landing WHILE the first is still working.
  const { restore } = await stageSite({ astroDir, pages: [{ path: 'home', markdown: '# a site\n' }] });
  const first = restore();
  await new Promise((r) => setImmediate(r));
  const second = restore();
  await Promise.all([first, second]);
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);

  // …and the renderer is genuinely free afterwards, not merely looking like it.
  const next = await stageSite({ astroDir, pages: [{ path: 'home', markdown: '# the next site\n' }] });
  await next.restore();
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);
});

// 🔴 A restore has to be able to run over a HALF-staged tree, not just a finished one: an abort
// lands wherever it lands. This walks the window rather than sampling one point in it.
test('a stage stopped at any point in the window still hands the whole renderer back', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const assetsDir = mkdtempSync(join(tmpdir(), 'tile-build-partial-assets-'));
  t.after(() => rmSync(assetsDir, { recursive: true, force: true }));
  mkdirSync(join(assetsDir, 'img'), { recursive: true });
  for (let i = 0; i < 200; i++) writeFileSync(join(assetsDir, `img/p${i}.bin`), `${i}\n`);

  // A stage does a bounded number of awaits; aborting after each Nth one walks across all of them.
  for (const ticks of [0, 1, 2, 3, 5, 8, 13, 21, 34]) {
    const stopping = new AbortController();
    const pending = stageSite({
      astroDir, pages: collectPages(IR), themeFile: THEME, assetsDir, blogDir: join(IR, 'posts'),
      signal: stopping.signal,
    });
    (async () => {
      for (let i = 0; i < ticks; i++) await new Promise((r) => setImmediate(r));
      stopping.abort();
    })();
    // Either it finished before the abort landed or it unwound — both must leave the same renderer.
    await pending.then(
      (r) => r.restore(),
      (err) => assert.equal(err.name, 'AbortError', `unexpected throw at tick ${ticks}: ${err.message}`),
    );
    assert.deepEqual(await snapshot(astroDir), before, `aborting after ${ticks} ticks left the renderer changed`);
    noStashLeft(astroDir);
  }
});

// 🔴 …and when it does fail, it fails in a sentence. `cli.mjs` prints `err.message` and nothing
// else, so a bare errno here is the whole of what a person gets.
test('a restore that cannot finish says where the renderer is and that it can be retried', async (t) => {
  if (process.getuid?.() === 0) return;   // root may unlink in a directory it cannot write
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const { restore } = await stageSite({ astroDir, pages: [{ path: 'home', markdown: '# a site\n' }] });

  t.after(() => { try { chmodSync(astroDir, 0o700); } catch { /* already back */ } });
  chmodSync(astroDir, 0o500);
  await assert.rejects(() => restore(), (err) => {
    assert.match(err.message, /the renderer could not be put back/);
    assert.match(err.message, /EACCES|EPERM/, 'the underlying errno is gone — nothing says what failed');
    assert.match(err.message, new RegExp(`${STASH_PREFIX}`), 'the stash holding the renderer is not named');
    assert.match(err.message, /content\/, blog\/, pagetile\/, public\//,
      'it names one directory and leaves the other three unmentioned — that was the bare ENOENT');
    assert.match(err.message, /retries and is safe/);
    return true;
  });

  chmodSync(astroDir, 0o700);
  await restore();
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);
});

// ── a signal, which is neither success nor a failed build nor a throw ───────────────────────────
// 🩸 …AND IT IS NOT THIS MODULE'S SIGNAL TO TAKE. `stageSite` used to install SIGINT/SIGTERM
// handlers on `process` the moment it was called, and those handlers ended in
// `process.exit(130/143)`. Measured 2026-09-07 against a host that manages its own shutdown: the
// host's own SIGTERM handler started draining, the library's handler exited underneath it, and the
// process left with 143 where it had asked for 0 — its "drained cleanly" line never printed. An
// `import` may not do that. The 130/143 belongs to `cli.mjs`, and `cli-signal.test.mjs` holds it
// there; what a library gets is the AbortSignal below.
test("a consumer's own SIGTERM handler and exit code survive a stageSite in flight", async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const dir = mkdtempSync(join(tmpdir(), 'tile-build-signal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // A host process that borrows the renderer AND owns its own shutdown: it drains, it restores in
  // its own order, and it leaves with the code it chose. Verbatim the shape measured in the review.
  const script = join(dir, 'consumer.mjs');
  writeFileSync(script, [
    `import { stageSite } from ${JSON.stringify(pathToFileURL(STAGE).href)};`,
    `const { restore } = await stageSite({ astroDir: ${JSON.stringify(astroDir)},`,
    "  pages: [{ path: 'home', markdown: '# another site entirely\\n' }] });",
    "console.log('LISTENERS ' + process.listenerCount('SIGINT') + ' ' + process.listenerCount('SIGTERM'));",
    'process.on(\'SIGTERM\', async () => {',
    "  console.log('CONSUMER: my own SIGTERM handler ran — draining for 300ms, then exit 0');",
    '  await new Promise((r) => setTimeout(r, 300));',
    '  await restore();',
    "  console.log('CONSUMER: drained cleanly');",
    '  process.exit(0);',
    '});',
    "console.log('STAGED');",
    'setInterval(() => {}, 1000);',
    '',
  ].join('\n'));

  const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } });
  let out = '';
  child.stdout.on('data', (b) => { out += b; });
  await new Promise((resolve, reject) => {
    const died = (c) => reject(new Error(`the consumer exited ${c} before it staged anything`));
    const timer = setTimeout(() => reject(new Error('the consumer never staged')), 20_000);
    child.on('exit', died);
    child.stdout.on('data', () => {
      if (!out.includes('STAGED')) return;
      clearTimeout(timer); child.off('exit', died); resolve();
    });
  });
  assert.match(out, /LISTENERS 0 0/,
    'stageSite put handlers on the host process — a library call may not own the host\'s signals');
  assert.deepEqual(await listStaged(join(astroDir, 'content')), ['home.md'],
    'the consumer is not actually holding the renderer — this case would prove nothing');

  const code = await new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGTERM'); });
  assert.match(out, /CONSUMER: drained cleanly/, 'the drain never finished — something exited underneath it');
  assert.equal(code, 0, "the consumer asked for exit 0 and the library decided otherwise");
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);
});

// 🔴 …and the thing a library IS allowed: a signal the caller owns. Aborting unwinds staging, puts
// the renderer back and REJECTS — it never exits, and it never registers anything on `process`.
test('the signal option unwinds staging and rejects, touching nothing on the process', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const sigints = process.listenerCount('SIGINT');
  const sigterms = process.listenerCount('SIGTERM');

  // Already aborted before the call: nothing is staged, and no lock is even taken.
  await assert.rejects(
    () => stageSite({ astroDir, pages: [{ path: 'home', markdown: '# a site\n' }], signal: AbortSignal.abort() }),
    (err) => { assert.equal(err.name, 'AbortError'); return true; },
  );
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);

  // …and aborted from INSIDE the staging window. The lock appearing is the window opening, so this
  // lands in it deterministically rather than on a timer that is a race on a slower machine.
  const assetsDir = mkdtempSync(join(tmpdir(), 'tile-build-abort-assets-'));
  t.after(() => rmSync(assetsDir, { recursive: true, force: true }));
  for (let i = 0; i < 400; i++) writeFileSync(join(assetsDir, `f${i}.txt`), `${i}\n`);

  const stopping = new AbortController();
  const pending = stageSite({
    astroDir, pages: [{ path: 'home', markdown: '# a site\n' }], assetsDir, signal: stopping.signal,
  });
  while (!existsSync(join(astroDir, LOCK_NAME))) await new Promise((r) => setImmediate(r));
  stopping.abort();
  await assert.rejects(() => pending, (err) => { assert.equal(err.name, 'AbortError'); return true; });

  assert.deepEqual(await snapshot(astroDir), before, 'an abort mid-stage left the renderer changed');
  noStashLeft(astroDir);
  assert.equal(process.listenerCount('SIGINT'), sigints, 'stageSite left a SIGINT listener behind');
  assert.equal(process.listenerCount('SIGTERM'), sigterms, 'stageSite left a SIGTERM listener behind');
});

// …and if a build is killed in a way no handler can catch (SIGKILL, a power cut), the stash it left
// is the ONLY witness: .gitignore hides it from `git status`, and a tarball has no git at all.
test('a stash left behind by an uncatchable kill is refused by name, and nothing is touched', async (t) => {
  const astroDir = makeRenderer(t);
  const orphan = join(astroDir, `${STASH_PREFIX}030MMv`);
  mkdirSync(join(orphan, 'content'), { recursive: true });
  writeFileSync(join(orphan, 'content/demo.md'), "the renderer's own example page\n");
  const before = await snapshot(astroDir);

  await assert.rejects(
    () => stageSite({ astroDir, pages: [{ path: 'home', markdown: '# the next site\n' }] }),
    (err) => {
      assert.match(err.message, /left its stash behind/);
      assert.match(err.message, new RegExp(`${STASH_PREFIX}030MMv`), 'the leftover directory is not named');
      return true;
    },
  );
  assert.deepEqual(await snapshot(astroDir), before,
    'refusing must not stage, stash or delete anything — the operator has to be able to look');
});

// ── restore on throw ────────────────────────────────────────────────────────────────────────────
// 🔴 The one that matters. Every early exit below happens AFTER content/ has been emptied and, in
// the assets case, after a site's theme has already been copied into the renderer. A stageSite that
// threw without restoring would leave the next site built here wearing this one's skin.
test('a throw restores the renderer — including a theme already staged', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  await assert.rejects(
    () => stageSite({
      astroDir, pages: collectPages(IR), themeFile: THEME,
      assetsDir: join(astroDir, 'no-such-assets-dir'),
    }),
    /assets dir not found/,
  );
  assert.equal(existsSync(join(astroDir, 'src/themes/paperkite.css')), false,
    "the site's theme was staged before the throw and must not survive it");
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);
});

// 🩸 The measured one. The shell orchestrator armed its restore trap BEFORE staging and then
// removed blog/ and pagetile/ unconditionally inside it — so a throw at the blog step deleted the
// renderer's own pagetile/, which had never been moved aside and could not be put back. The
// renderer stayed broken for every build after it, with nothing said.
test('a throw at the blog step does not delete a directory it never stashed', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  await assert.rejects(
    () => stageSite({ astroDir, pages: collectPages(IR), themeFile: THEME, blogDir: join(astroDir, 'nope') }),
    /blog dir not found/,
  );
  assert.equal(readFileSync(join(astroDir, 'pagetile/a-demo.book.md'), 'utf8'), DEMO['pagetile/a-demo.book.md']);
  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);
});

test('the theme guards, each of which throws after content/ was emptied', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const pages = collectPages(IR);

  // Declares a skin, was handed none: the build would succeed wearing the baseline skin.
  await assert.rejects(() => stageSite({ astroDir, pages }), /declares 'theme: paperkite' but no themeFile/);
  assert.deepEqual(await snapshot(astroDir), before);

  // Handed a skin, declares none: nothing would ever load it.
  await assert.rejects(
    () => stageSite({ astroDir, pages: [{ path: 'home', markdown: '# no theme line\n' }], themeFile: THEME }),
    /the IR declares no 'theme:'/,
  );
  assert.deepEqual(await snapshot(astroDir), before);

  // A theme name is a filename, and it arrives from writable site content.
  await assert.rejects(
    () => stageSite({ astroDir, pages: [{ path: 'home', markdown: 'theme: ../../../../pwn\n' }], themeFile: THEME }),
    /unusable 'theme: \.\.\/\.\.\/\.\.\/\.\.\/pwn'/,
  );
  assert.equal(existsSync(join(astroDir, 'src/themes/../../../../pwn.css')), false);
  assert.deepEqual(await snapshot(astroDir), before);

  // Refusing to shadow a theme the renderer ships under the same name.
  writeFileSync(join(astroDir, 'src/themes/paperkite.css'), '/* the renderer\'s own */\n');
  const withShipped = await snapshot(astroDir);
  await assert.rejects(() => stageSite({ astroDir, pages, themeFile: THEME }), /Refusing to shadow it/);
  assert.deepEqual(await snapshot(astroDir), withShipped,
    "the renderer's own theme file must still be there — restore deletes only what we staged");

  noStashLeft(astroDir);
});

test('a missing theme file, a missing blog dir and a bad page array all throw before anything is lost', async (t) => {
  const astroDir = makeRenderer(t);
  const before = await snapshot(astroDir);
  const pages = collectPages(IR);

  await assert.rejects(() => stageSite({ astroDir, pages, themeFile: join(astroDir, 'nope.css') }),
    /theme file not found/);
  await assert.rejects(() => stageSite({ astroDir, pages, themeFile: THEME, blogDir: join(astroDir, 'nope') }),
    /blog dir not found/);
  await assert.rejects(() => stageSite({ astroDir, pages: [{ path: 'home' }] }), /each page needs \{path, markdown\}/);
  await assert.rejects(() => stageSite({ astroDir, pages: 'not an array' }), /pages must be an array/);
  await assert.rejects(() => stageSite({ pages }), /astroDir is required/);
  await assert.rejects(() => stageSite({ astroDir: join(astroDir, 'content'), pages }),
    /not a renderer directory/);

  assert.deepEqual(await snapshot(astroDir), before);
  noStashLeft(astroDir);
});
