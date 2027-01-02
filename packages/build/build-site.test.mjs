// buildSite end to end — the fixture site, the real renderer, real HTML on disk.
//
// This is the only test here that proves the promise: an IR directory in, a directory of static
// HTML out, and the renderer put back. It needs the renderer's dependencies, so it SAYS SO by name
// when they are absent rather than passing quietly on a check that never ran — the same shape
// scripts/test.sh uses for the astro smoke.

import '../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildSite, RENDERER_SUBPATH } from './index.mjs';
import { listStaged } from './stage.mjs';
import { compileTheme, CUSTOM_CSS_MARKER } from './theme/theme-compile.js';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const IR = fileURLToPath(new URL('./fixtures/ir', import.meta.url));
const THEME = fileURLToPath(new URL('./fixtures/theme.css', import.meta.url));
const ASTRO = join(ENGINE, RENDERER_SUBPATH);

test('compiled paint ownership reaches the rendered body independently of custom CSS', {
  skip: !existsSync(join(ASTRO, 'node_modules')) && 'renderer dependencies are absent',
}, async (t) => {
  const irDir = mkdtempSync(join(tmpdir(), 'tile-paint-ir-'));
  const outDir = mkdtempSync(join(tmpdir(), 'tile-paint-out-'));
  t.after(() => {
    rmSync(irDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  });
  writeFileSync(join(irDir, '_site.md'), '---\nbrand: Theme Fixture\nlang: en-US\ntheme: sample\n---\n');
  writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Theme\nlang: en-US\n---\n\n## Theme\n\nBody.\n');
  const adjustment = 'h2 { letter-spacing: -0.02em; }';
  const legacyDivider = `/* ${CUSTOM_CSS_MARKER} ── custom CSS, verbatim from the _theme.md body ── */`;
  for (const [paint, customCss] of [
    [undefined, adjustment],
    [undefined, `/* no ${CUSTOM_CSS_MARKER} */\n${adjustment}`],
    ['base', `${legacyDivider}\n${adjustment}`],
    ['own', adjustment],
    ['own', ''],
  ]) {
    const meta = { name: 'sample', ...(paint ? { paint } : {}) };
    const themeFile = join(irDir, 'theme.css');
    writeFileSync(themeFile, compileTheme(meta, customCss).css);
    const result = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://theme.example', themeFile });
    assert.equal(result.code, 0, 'the renderer builds the compiled theme');
    const html = readFileSync(join(outDir, 'index.html'), 'utf8');
    const body = /<body\b[^>]*>/.exec(html)?.[0];
    assert.ok(body, 'the build emitted a body');
    assert.equal(body.includes('data-theme-custom'), paint === 'own', `paint=${paint}, CSS=${JSON.stringify(customCss)}`);
    if (customCss) assert.ok(html.includes(adjustment), 'the adjustment reaches the page in both modes');
  }
});

test('a page says what its theme draws itself', {
  skip: !existsSync(join(ASTRO, 'node_modules')) && 'renderer dependencies are absent',
}, async (t) => {
  const irDir = mkdtempSync(join(tmpdir(), 'tile-icon-ir-'));
  const outDir = mkdtempSync(join(tmpdir(), 'tile-icon-out-'));
  t.after(() => {
    rmSync(irDir, { recursive: true, force: true });
    rmSync(outDir, { recursive: true, force: true });
  });
  writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: Theme\nlang: en-US\n---\n\n## Theme\n\nBody.\n');
  const themeFile = join(irDir, 'theme.css');
  const moon = '.rf-theme-toggle-icon::before { content: "\\263E"; }';
  writeFileSync(join(irDir, '_site.md'), '---\nbrand: Theme Fixture\nlang: en-US\ntheme: sample\ncolor-scheme: toggle\n---\n');
  for (const [paint, customCss, want] of [
    ['base', moon, 'icon'],
    ['base', '.rf-theme-toggle { border-radius: 4px; }', undefined],
    ['base', `${moon} .st-ordered { list-style: none; }`, 'icon steps'],
    ['own', moon, undefined],
  ]) {
    writeFileSync(themeFile, compileTheme({ name: 'sample', paint }, customCss).css);
    assert.equal((await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://theme.example', themeFile })).code, 0);
    const body = /<body\b[^>]*>/.exec(readFileSync(join(outDir, 'index.html'), 'utf8'))[0];
    assert.equal(/data-theme-draws="([^"]*)"/.exec(body)?.[1], want, `paint ${paint}: ${customCss}`);
  }
});

if (!existsSync(join(ASTRO, 'node_modules'))) {
  console.log(`  · buildSite end-to-end SKIPPED — no ${RENDERER_SUBPATH}/node_modules (run npm install there)`);
  console.log('    (it is the only test in this package that builds real pages; a green run without it is narrower)');
} else {
  test('buildSite turns the fixture IR into static HTML and hands the renderer back', async (t) => {
    const outDir = mkdtempSync(join(tmpdir(), 'tile-build-out-'));
    t.after(() => rmSync(outDir, { recursive: true, force: true }));
    const rendererBefore = await listStaged(join(ASTRO, 'content'));

    const result = await buildSite({
      irDir: IR,
      engineDir: ENGINE,
      outDir,
      siteUrl: 'https://paper-kite.example',
      themeFile: THEME,
    });

    assert.equal(result.code, 0, 'astro build exited non-zero');
    assert.equal(result.pageCount, 7);
    assert.equal(result.outDir, outDir);

    // The home page and the nested page — the two shapes the whole path mapping exists for.
    const home = join(outDir, 'index.html');
    const terms = join(outDir, 'legal/terms/index.html');
    assert.ok(existsSync(home), 'no index.html for the home page');
    assert.ok(existsSync(terms), 'no index.html for the nested legal/terms page');
    assert.match(readFileSync(home, 'utf8'), /Paper Kite Atelier/);
    assert.match(readFileSync(terms, 'utf8'), /Terms/);

    // A locale home collapses to /zh-tw/, which is the defect the collapse rule exists for.
    assert.ok(existsSync(join(outDir, 'zh-tw/index.html')), 'no index.html for the zh-tw locale home');
    assert.equal(existsSync(join(outDir, 'zh-tw/home/index.html')), false,
      'the locale home did not collapse — /zh-tw/home/ is the wrong route');

    // 🔴 The renderer's OWN example pages must not be in this site. If they are, the stash did not
    // happen and somebody else's demo content is about to be served under this site's domain.
    for (const stray of ['blocks', 'markers', 'forms']) {
      assert.equal(existsSync(join(outDir, stray, 'index.html')), false,
        `the renderer's own /${stray} page built into this site`);
    }

    // …and the renderer is back to how it was found.
    assert.deepEqual(await listStaged(join(ASTRO, 'content')), rendererBefore);
    assert.equal(existsSync(join(ASTRO, 'src/themes/paperkite.css')), false,
      "the site's theme stayed behind in the renderer");
  });
}

// reef#2301 — the site-wide `announce` gained `announce-href` and `announce-until`. Built for real,
// because the promise is about what lands in the HTML: no `until` ⇒ the band exactly as before; a
// past `until` ⇒ nothing at all; a future one ⇒ a corner card the browser takes down itself.
// A page may override a site key, so one build carries all four shapes, one page each.
if (existsSync(join(ASTRO, 'node_modules'))) {
  test('announce: band unchanged, past `until` renders nothing, future `until` renders the card', async (t) => {
    const irDir = mkdtempSync(join(tmpdir(), 'tile-announce-ir-'));
    const outDir = mkdtempSync(join(tmpdir(), 'tile-announce-out-'));
    t.after(() => { rmSync(irDir, { recursive: true, force: true }); rmSync(outDir, { recursive: true, force: true }); });
    const page = (name, fm) => writeFileSync(join(irDir, `${name}.md`),
      `---\nsitetile-page: ${name}\ntitle: ${name}\nlang: en-US\n${fm}\n---\n\n## ${name}\n\nBody of ${name}.\n`);
    writeFileSync(join(irDir, '_site.md'), '---\nbrand: Announce Fixture\nlang: en-US\n---\n');
    page('home', 'announce: Plain band text');
    page('linked', 'announce: Linked band text\nannounce-href: /home/');
    page('past', 'announce: Expired promo\nannounce-until: 2020-01-01T00:00:00+09:00');
    page('future', 'announce: Spring class enrolling\nannounce-href: /linked/\nannounce-until: 2099-12-01T23:59:00+09:00');
    page('unsafe', 'announce: Unsafe link\nannounce-href: javascript:alert(1)');

    const result = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://announce.example' });
    assert.equal(result.code, 0, 'astro build exited non-zero');
    const html = (p) => readFileSync(join(outDir, p, 'index.html'), 'utf8');

    // string-only — byte-identical to the band every existing site already has.
    assert.ok(html('').includes('<div class="rf-announce" role="note">Plain band text</div>'),
      'the string-only announce is no longer the exact band it was');
    assert.doesNotMatch(html(''), /rf-announce-card/, 'a string-only announce grew a card');
    // past until — nothing rendered: no band, no card, no script for it.
    assert.doesNotMatch(html('past'), /rf-announce/, 'an expired announce still renders');
    assert.doesNotMatch(html('past'), /Expired promo/, 'the expired text is still on the page');
    // href without until — still the band, with the text as its link.
    assert.ok(html('linked').includes('<div class="rf-announce" role="note"><a href="/home/">Linked band text</a></div>'),
      'announce-href without until did not link the band');
    // href through safeHref — a javascript: destination is dropped, the text stays.
    assert.ok(html('unsafe').includes('<div class="rf-announce" role="note">Unsafe link</div>'),
      'a javascript: announce-href was not dropped');
    // future until — the corner card: data-until, the link, the ×, the countdown slot.
    const card = html('future').match(/<aside class="rf-announce-card"[\s\S]*?<\/aside>/);
    assert.ok(card, 'a future until did not render .rf-announce-card');
    assert.match(card[0], /data-until="2099-12-01T14:59:00\.000Z"/, 'until is not normalised to UTC ISO on the card');
    assert.match(card[0], /<a class="rf-announce-t" href="\/linked\/">Spring class enrolling<\/a>/, 'the card lost its link');
    assert.match(card[0], /<span class="rf-announce-cd" data-until="2099-12-01T14:59:00\.000Z" data-prefix="Ends in "><\/span>/, 'no countdown slot');
    assert.match(card[0], /<button type="button" class="rf-announce-x" aria-label="Close" hidden>×<\/button>/, 'no × button');
    assert.doesNotMatch(html('future'), /class="rf-announce"/, 'a card page also drew the band');
    // The before-first-paint guard is the card's next sibling — its whole contract.
    assert.match(html('future'), /<\/aside>\s*<script>\(function\(\)\{var s=document\.currentScript/, 'the guard does not follow the card');
    // …and only a card page carries any of it.
    assert.doesNotMatch(html(''), /rf-announce-x:|announce-card/, 'a band page ships the card\'s script');

    // 🩸 The runtime is a separate wire from the markup: drop SiteLayout's
    // `<script>import '…/announce-card.js'</script>` and every assertion above stayed green (tile#192
    // review), while the page shipped a card whose countdown never fills, whose × stays hidden, and
    // which a page left open past its deadline never takes down. So this RUNS what the built page
    // ships — the module script that mounts the card — against a stand-in card under a chosen clock,
    // and asserts the three things only that module does.
    const future = html('future');
    const modules = [...future.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
    const mount = modules.filter((m) => m[1].includes('.rf-announce-card'));
    assert.equal(mount.length, 1, 'the card page does not ship exactly one module that mounts .rf-announce-card');
    assert.ok(mount[0].index > future.indexOf('</aside>'), 'the card\'s module comes before the card it mounts');
    const until = Date.parse('2099-12-01T14:59:00.000Z');
    let now = until - 2 * 864e5;
    const timers = [];
    const store = new Map();
    let removed = false;
    let onClick = null;
    const text = { textContent: 'Spring class enrolling' };
    const cd = { textContent: '', getAttribute: (n) => (n === 'data-prefix' ? 'Ends in ' : null) };
    const x = { hidden: true, addEventListener: (type, fn) => { if (type === 'click') onClick = fn; } };
    const fakeCard = {
      getAttribute: (n) => (n === 'data-until' ? '2099-12-01T14:59:00.000Z' : null),
      querySelector: (s) => ({ '.rf-announce-t': text, '.rf-announce-cd': cd, '.rf-announce-x': x })[s] || null,
      remove: () => { removed = true; },
    };
    const run = () => {
      const FakeDate = class extends Date { static now() { return now; } };
      vm.runInNewContext(mount[0][1], {
        Date: FakeDate,
        setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
        localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
        document: { querySelectorAll: (s) => (s === '.rf-announce-card' ? [fakeCard] : []), querySelector: () => null },
      });
    };
    run();
    assert.equal(x.hidden, false, 'the shipped module did not unhide the ×');
    assert.match(cd.textContent, /^Ends in /, 'the shipped module did not fill the countdown');
    assert.ok(timers.length > 0, 'the shipped module scheduled no tick — a page left open never reaches the deadline');
    onClick();
    assert.equal(removed, true, 'the shipped module\'s × did not take the card down');
    assert.equal(store.get('rf-announce-x:2099-12-01T14:59:00.000Z:Spring class enrolling'), '1',
      'the shipped module\'s × did not remember the dismissal under the guard\'s key');
    // A fresh mount, then the clock passes the deadline with the page still open.
    removed = false; timers.length = 0; run();
    now = until;
    timers.at(-1).f();
    assert.equal(removed, true, 'the shipped module left the card up past its deadline');
  });
}

// The site's theme file is inlined into a <style> element. Whatever the file carries — here a
// closer the compiler would have stripped, handed to the build directly — the built page must keep
// it inside the element: one `</style` per style element, and legitimate CSS byte-identical.
if (existsSync(join(ASTRO, 'node_modules'))) {
  test('theme: an inlined theme cannot close its <style> element; legitimate CSS is untouched', async (t) => {
    const irDir = mkdtempSync(join(tmpdir(), 'tile-style-ir-'));
    const outDir = mkdtempSync(join(tmpdir(), 'tile-style-out-'));
    const themeFile = join(irDir, 'theme.css');
    t.after(() => { rmSync(irDir, { recursive: true, force: true }); rmSync(outDir, { recursive: true, force: true }); });
    writeFileSync(join(irDir, '_site.md'), '---\nbrand: Style Fixture\nlang: en-US\ntheme: closerprobe\n---\n');
    writeFileSync(join(irDir, 'home.md'), '---\nsitetile-page: home\ntitle: home\nlang: en-US\n---\n\n## home\n\nBody.\n');
    const legit = [
      '@import url("/fonts/x.css");',
      '.a::before { content: "<b> 1 < 2"; }',
      '.b { background: url("/img/x.png"); }',
      '<!-- .c { color: red; } -->',
    ].join('\n');
    writeFileSync(themeFile, `${legit}\n.x{}</sTyLe><i data-probe="after-closer"></i>\n.y{}</STYLE >\n`);

    const result = await buildSite({ irDir, engineDir: ENGINE, outDir, siteUrl: 'https://style.example', themeFile });
    assert.equal(result.code, 0, 'astro build exited non-zero');
    const html = readFileSync(join(outDir, 'index.html'), 'utf8');

    const opens = [...html.matchAll(/<style\b[^>]*>/gi)];
    const closes = [...html.matchAll(/<\/style/gi)];
    assert.ok(opens.length > 0, 'no inline <style> element on the page');
    assert.equal(closes.length, opens.length, 'the page does not have exactly one </style per <style> element');
    // Each element's text runs to the next closer; the theme's element is the one with the probe.
    const bodies = opens.map((m) => {
      const start = m.index + m[0].length;
      return html.slice(start, html.slice(start).search(/<\/style/i) + start);
    });
    const theme = bodies.filter((b) => b.includes('data-probe="after-closer"'));
    assert.equal(theme.length, 1, 'the text after the theme\'s closer is not inside the theme\'s <style> element');
    assert.ok(theme[0].includes('.y{}'), 'the theme\'s element ended before the end of the theme');
    // The leading @import is the one deliberate rewrite (tile#211): CSS ignores an @import inside a
    // block, so it is lifted ahead of the theme's layer block and named into that layer itself.
    // Everything after it is inlined byte-identical.
    const [legitImport, ...legitRest] = legit.split('\n');
    assert.ok(theme[0].startsWith('@import url("/fonts/x.css") layer(reef.theme);\n@layer reef.theme {\n'),
      'the leading @import was not lifted ahead of the theme\'s layer block');
    assert.ok(!theme[0].includes(legitImport), 'the original @import is still in the theme\'s sheet');
    assert.ok(theme[0].includes(legitRest.join('\n')), 'legitimate theme CSS was not inlined byte-identical');
  });
}

// 🩸 …and "SKIPPED" only means something if something can make it stop being true. The CI workflow
// ran `bash scripts/test.sh` and installed nothing at all, while the renderer's node_modules is
// gitignored — so the case above, the only one in this repo that turns an IR directory into real
// HTML, had never run there once. A long green scrolled past its own skip line. These two hold the
// install step and the announcement in place; without them this file goes quiet again and no gate
// notices. Measured 2026-09-07 on a clean clone.
test('CI installs the renderer\'s dependencies, so the case above is not skipped there', () => {
  const workflow = readFileSync(join(ENGINE, '.github/workflows/ci.yml'), 'utf8');
  assert.match(workflow, /npm ci --prefix packages\/sitetile\/astro/,
    'the workflow no longer installs the renderer — this file\'s end-to-end case is dead in CI');
  assert.ok(workflow.indexOf('npm ci --prefix') < workflow.indexOf('bash scripts/test.sh'),
    'the install must come before the suite that needs it');
});

test('scripts/test.sh says out loud whether the end-to-end ran', () => {
  const suite = readFileSync(join(ENGINE, 'scripts/test.sh'), 'utf8');
  assert.match(suite, /packages\/build END-TO-END SKIPPED/,
    'nothing announces the skip, so a green run cannot be told from a narrower one');
  assert.match(suite, /packages\/build\/\*\.test\.mjs/, 'this package is not in SUITE_GLOBS at all');
});

test('buildSite refuses a directory that is not an engine checkout', async () => {
  await assert.rejects(
    () => buildSite({ irDir: IR, engineDir: tmpdir(), outDir: join(tmpdir(), 'unused') }),
    /not an engine checkout/,
  );
});

test('buildSite states its three required arguments by name', async () => {
  await assert.rejects(() => buildSite({}), /irDir is required/);
  await assert.rejects(() => buildSite({ irDir: IR }), /engineDir is required/);
  await assert.rejects(() => buildSite({ irDir: IR, engineDir: ENGINE }), /outDir is required/);
});
