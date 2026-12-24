#!/usr/bin/env node
// reef#4125: a blog page on a phone does not scroll sideways because of a long unbroken run of text
// in a post body, or because one wide child widened a blog layout a theme made a grid.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/blog-overflow.smoke.mjs [--engine chromium|webkit] [--shots <dir>]
//
// 🩸 Measured on a migrated blog at 390 px: 20 of 226 posts scrolled sideways. 19 held a long URL —
// `.bl-body` had no `overflow-wrap`, so a URL stayed on one line however long it was. One held a
// wide table inside a post layout the site's theme laid out as a grid: a grid child's automatic
// minimum width is its content's, so the whole column grew to the table's width and every
// paragraph of the post was laid out that wide.
//
// Two sites are built through the normal build path (packages/build/cli.mjs, IR in, HTML out):
//
//   rail   a blog with a sidebar on its index, archives and posts, under a theme that lays
//          `.bl-post-layout` and `.bl-index[data-sidebar]` out as grids (the renderer ships no
//          columns for them; a theme does). The sidebar holds a code block with one long line.
//   bare   the same posts with no sidebar and no theme: the renderer's own stylesheet alone.
//
// At 390 and 1440 px, a wide table and a long URL must not widen the page. Only the
// table's scroll container overflows, and its images keep their natural size up to 260 px.
// Tables retain native layout, headers and cells, and can be scrolled with the keyboard. The
// space before and after a table, wide or narrow, is what it is without the scroll wrapper; an
// authored image width is kept up to the cap; a captioned table's scroller is named by its caption.
// Other pages keep the existing desktop width comparison with wrapping switched off.
//
// Engines: with no --engine it runs in chromium AND webkit and names any engine this Playwright
// cannot launch. A run where no engine launched fails. scripts/test.sh runs this from the same
// gated block as the other real-render smokes (it needs Playwright and the renderer's deps).
import '../../../test/lib/test-tmp.mjs'; // one temp root for this process, removed when it ends
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.resolve(HERE, '../../..');
const ASTRO = path.join(ENGINE, 'packages/sitetile/astro');
const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const ENGINES = opt('--engine') ? [opt('--engine')] : ['chromium', 'webkit'];
const SHOTS = opt('--shots') ? path.resolve(opt('--shots')) : '';

if (!existsSync(path.join(ASTRO, 'node_modules/astro'))) {
  console.log('SKIPPED blog-overflow smoke — run npm ci --prefix packages/sitetile/astro');
  process.exit(0);
}

// ── fixtures ────────────────────────────────────────────────────────────────────────────────────
// 200 characters with no space and no hyphen: nothing a browser would break at by itself.
const HOST = 'example.com';
const LONG_URL = `https://${HOST}/archive/`.padEnd(200, 'report2026q3section');
assert.equal(LONG_URL.length, 200);
// Twelve columns of words that cannot break: wider than either viewport.
const COLS = ['Specification', 'Manufacturer', 'Displacement', 'Transmission', 'Acceleration', 'Consumption', 'Measurements', 'Availability', 'Configuration', 'Compatibility', 'Documentation', 'Certification'];
const TABLE = [`| ${COLS.join(' | ')} |`, `| ${COLS.map(() => '---').join(' | ')} |`,
  `| ![Small sample](/table-small.svg) | ![Large sample](/table-large.svg) | ${COLS.slice(2).map(() => 'Sample').join(' | ')} |`,
  ...[1, 2, 3].map((r) => `| ${COLS.map((c) => `${c}${r}`).join(' | ')} |`)].join('\n');
// A table narrower than either viewport, with the same two images.
const NARROW = ['| Name | Image |', '| --- | --- |', '| Small | ![Small sample](/table-small.svg) |', '| Large | ![Large sample](/table-large.svg) |'].join('\n');
const PROSE = 'An ordinary paragraph of several words, which wraps wherever the column ends and so says how wide that column is.';
const post = (title, date, cat, tags, body) =>
  `---\ntitle: ${title}\ndate: ${date}\ncategories: [${cat}]\ntags: [${tags}]\n---\n${body}\n`;
const POSTS = {
  'posts/long-url.md': post('A long address', '2026-03-20', 'garden', 'spring', `${PROSE}\n\nSee ${LONG_URL} for the rest.\n\n${PROSE}`),
  'posts/wide-table.md': post('A wide table', '2026-03-12', 'garden', 'spring', `${PROSE}\n\n${TABLE}\n\nSee ${LONG_URL} for the rest.\n\n${PROSE}`),
  'posts/narrow-table.md': post('A narrow table', '2026-03-08', 'garden', 'spring', `${PROSE}\n\n${NARROW}\n\n${PROSE}`),
  'posts/section-table.md': post('A section table', '2026-03-07', 'garden', 'spring', `## Earlier\n\n### Sizes *available*\n\n${PROSE}\n\n${NARROW}\n\n${PROSE}`),
  'posts/plain.md': post('Plain prose', '2026-03-03', 'garden', 'spring', `${PROSE}\n\n${PROSE}`),
};
const IMAGES = Object.fromEntries([['small', 100], ['large', 1000]].map(([name, width]) =>
  [`public/table-${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width / 2}"><rect width="100%" height="100%" fill="#4682b4"/></svg>`]));
const HOME = '---\nsitetile-page: home\ntitle: Home\n---\n\n## Home\n%% sitetile: prose %%\n\nBody.\n';
const ROUTES = ['packages: blog', 'blog-title: Field Notes', 'blog-category-routes: true', 'blog-tag-routes: true', 'blog-date-routes: true'];
// One line of code far longer than a phone is wide, in the sidebar's own block. A code block
// scrolls inside itself, so it never has to widen anything — unless the grid child holding it
// may not shrink below its content.
const RAIL_BLOCK = ['blog-sidebar-blocks: |', '  ## A note', '  ```', `  curl --silent --show-error --location --output report.json --header accept:application/json ${'x'.repeat(80)}`, '  ```'];
const THEME_NAME = 'overflowrail';
// What a site's theme adds: the two-column arrangement, one column on a narrow screen. Plain `1fr`
// tracks, the way they are usually written.
const THEME_CSS = `/* fixture theme: the blog's columns */
.bl-post-layout, .bl-index[data-sidebar] { display: grid; grid-template-columns: 1fr; gap: 2rem; }
@media (min-width: 900px) {
  .bl-post-layout, .bl-index[data-sidebar] { grid-template-columns: 1fr 280px; }
}
`;
const site = (lines) => `---\nbrand: Overflow Test\nlang: en\n${lines.join('\n')}\n---\n`;
const SITES = {
  rail: {
    theme: THEME_CSS,
    files: { '_site.md': site([...RAIL_BLOCK, `theme: ${THEME_NAME}`, ...ROUTES, 'blog-sidebar: true', 'blog-post-sidebar: right']), 'home.md': HOME, ...POSTS, ...IMAGES },
  },
  bare: { theme: '', files: { '_site.md': site(ROUTES), 'home.md': HOME, ...POSTS, ...IMAGES } },
};
// The rules under test, switched back off: what the same page measures without them. An unlayered
// sheet, so it outranks the renderer's own whatever layer that sits in.
const RULES_OFF = '.bl-body { overflow-wrap: normal; } .bl-post-layout > *, .bl-index[data-sidebar] > * { min-width: auto; }';

// page → what it must hold for the measurement to mean anything.
const PAGES = {
  rail: {
    'long-url': ['/devlog/long-url/', '.bl-post-layout .bl-body'],
    'wide-table': ['/devlog/wide-table/', '.bl-post-layout .bl-body table'],
    'narrow-table': ['/devlog/narrow-table/', '.bl-post-layout .bl-body table img'],
    'section-table': ['/devlog/section-table/', '.bl-post-layout .bl-body table'],
    plain: ['/devlog/plain/', '.bl-post-layout .bl-sidebar pre'],
    index: ['/devlog/', '.bl-index[data-sidebar] .bl-sidebar pre'],
    category: ['/category/garden/', '.bl-index[data-sidebar] .bl-sidebar pre'],
    tag: ['/tag/spring/', '.bl-index[data-sidebar] .bl-sidebar pre'],
    month: ['/2026/03/', '.bl-index[data-sidebar] .bl-sidebar pre'],
  },
  bare: {
    'long-url': ['/devlog/long-url/', '.bl-body'],
    'wide-table': ['/devlog/wide-table/', '.bl-body table'],
    'narrow-table': ['/devlog/narrow-table/', '.bl-body table img'],
    'section-table': ['/devlog/section-table/', '.bl-body table'],
    index: ['/devlog/', '.bl-index'],
    category: ['/category/garden/', '.bl-index'],
  },
};
const NO_SCROLL = { rail: ['long-url', 'narrow-table', 'plain', 'index', 'category', 'tag', 'month'], bare: ['long-url', 'narrow-table', 'index', 'category'] };
const TABLE_PAGES = ['wide-table', 'narrow-table'];
// The only pages allowed to scroll sideways at 1440 with the rules off: the ones whose fixture is
// wider than a desktop column as well. Every other page must not, and must keep every width.
const DESK_OVERFLOW = { rail: ['long-url', 'wide-table'], bare: ['long-url', 'wide-table'] };

let passed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`ok ${name}`); }
  catch (e) { process.exitCode = 1; console.error(`FAIL ${name}: ${e.message}`); }
}

// ── build ───────────────────────────────────────────────────────────────────────────────────────
const work = mkdtempSync(path.join(tmpdir(), 'tile-blog-overflow-'));
const dist = {};
for (const [name, def] of Object.entries(SITES)) {
  const irDir = path.join(work, name, 'ir');
  for (const [rel, body] of Object.entries(def.files)) {
    mkdirSync(path.dirname(path.join(irDir, rel)), { recursive: true });
    writeFileSync(path.join(irDir, rel), body);
  }
  const args = [path.join(ENGINE, 'packages/build/cli.mjs'), irDir, path.join(work, name, 'out'), '--site-url', `https://${HOST}`, '--engine', ENGINE, '--assets', path.join(irDir, 'public')];
  if (def.theme) {
    writeFileSync(path.join(work, name, 'theme.css'), def.theme);
    args.push('--theme', path.join(work, name, 'theme.css'));
  }
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(r.status, 0, `build failed for the ${name} site:\n${`${r.stdout}\n${r.stderr}`.slice(-1500)}`);
  dist[name] = path.join(work, name, 'out');
}

const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.xml': 'application/xml' };
const serve = (root) => new Promise((resolve) => {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.join(root, pathname, path.extname(pathname) ? '' : 'index.html');
    try {
      const body = readFileSync(file);
      res.setHeader('Content-Type', TYPES[path.extname(file)] || 'text/html; charset=utf-8');
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  server.listen(0, '127.0.0.1', () => resolve(server));
});

// ── measure ─────────────────────────────────────────────────────────────────────────────────────
// Every box whose width a reader would see change. `tag#n` keys, so two runs line up box for box.
const measure = (page) => page.evaluate(() => {
  const de = document.documentElement;
  const out = { scrollWidth: de.scrollWidth, clientWidth: de.clientWidth, boxes: {}, table: null, article: null };
  const sel = '.bl-post-layout, .bl-post-layout > *, .bl-index, .bl-index > *, .bl-post, .bl-body, .bl-body *, .bl-sidebar *, .bl-list, .bl-entry, .bl-title, .bl-desc';
  const seen = {};
  for (const el of document.querySelectorAll(sel)) {
    const k = el.tagName.toLowerCase() + (el.classList[0] ? `.${el.classList[0]}` : '');
    seen[k] = (seen[k] || 0) + 1;
    out.boxes[`${k}#${seen[k]}`] = Math.round(el.getBoundingClientRect().width * 100) / 100;
  }
  const article = document.querySelector('.bl-post');
  if (article) out.article = Math.round(article.getBoundingClientRect().width * 100) / 100;
  const table = document.querySelector('.bl-body table');
  if (table) {
    const r = table.getBoundingClientRect();
    out.table = { width: Math.round(r.width * 100) / 100, right: Math.round(r.right * 100) / 100 };
  }
  return out;
});

// The vertical gap a reader sees between each post table's own edges and the blocks before and
// after it (the scroll wrapper, when there is one, decides which blocks those are; its box is not
// what is measured, since a margin kept inside it would not show) — then the same with every
// wrapper taken out again, which is the markup the renderer produced before tables were wrapped.
const tableGaps = (page) => page.evaluate(() => {
  const read = () => [...document.querySelectorAll('.bl-body table')].filter(t => !t.parentElement.closest('.bl-body table')).map((t) => {
    const box = t.closest('.bl-table-scroll') || t;
    const r = t.getBoundingClientRect();
    const prev = box.previousElementSibling?.getBoundingClientRect();
    const next = box.nextElementSibling?.getBoundingClientRect();
    const px = (n) => Math.round(n * 100) / 100;
    return { before: prev ? px(r.top - prev.bottom) : null, after: next ? px(next.top - r.bottom) : null };
  });
  const wrapped = read();
  for (const w of document.querySelectorAll('.bl-body .bl-table-scroll')) w.replaceWith(...w.childNodes);
  return { wrapped, unwrapped: read() };
});

// Read Chromium's native accessibility tree, matching the focused wrapper itself so an
// unrelated named region cannot make this check pass. Other engines still check semantics.
async function namedPostTable(page, engineName, expectedName) {
  const scrollers = page.locator('.bl-body .bl-table-scroll');
  assert.ok(await scrollers.count() > 0);
  for (const scroller of await scrollers.all()) {
    assert.equal(await scroller.getAttribute('tabindex'), '0');
    assert.equal(await scroller.getAttribute('aria-label'), null);
    await scroller.focus();
    if (engineName === 'chromium') {
      const session = await page.context().newCDPSession(page);
      try {
        const { root } = await session.send('DOM.getDocument');
        const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.bl-body .bl-table-scroll:focus' });
        const { node } = await session.send('DOM.describeNode', { nodeId });
        const { nodes } = await session.send('Accessibility.getFullAXTree');
        const focused = nodes.find(ax => ax.backendDOMNodeId === node.backendNodeId);
        assert.ok(focused, 'the focused wrapper is present in Chromium accessibility tree');
        assert.equal(focused.role?.value, 'region');
        assert.ok(focused.name?.value?.trim(), 'the scroll region has a nonempty accessible name');
        assert.equal(focused.name.value, expectedName);
      } finally { await session.detach(); }
    } else {
      assert.equal(await page.getByRole('region', { name: expectedName, exact: true }).count(), 1);
    }
    assert.ok(await scroller.getAttribute('aria-labelledby'));
  }
}

// Post markdown has no table caption, so the helper's own output for a captioned table is put into
// the rendered page and read back through the accessibility tree.
const { scrollableTables } = await import('../astro/src/lib/blog-tables.mjs');
const CAPTIONED_HTML = scrollableTables('<table class="st-table"><caption>Sizes</caption><thead><tr><th>Name</th></tr></thead><tbody><tr><td>Small</td></tr></tbody></table>');

const servers = {};
let launched = 0;
try {
  for (const name of Object.keys(SITES)) servers[name] = await serve(dist[name]);
  const origin = (name) => `http://127.0.0.1:${servers[name].address().port}`;
  const pw = await import(process.env.PLAYWRIGHT || 'playwright');
  for (const engineName of ENGINES) {
    const type = pw[engineName] ?? pw.default?.[engineName];
    let browser;
    try { browser = await type.launch(); }
    catch (e) { console.log(`· ${engineName}: NOT RUN — this Playwright cannot launch it (${String(e.message).split('\n')[0]})`); continue; }
    launched++;
    try {
      const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      for (const [siteName, pages] of Object.entries(PAGES)) {
        for (const [id, [url, must]] of Object.entries(pages)) {
          const label = `${engineName} ${siteName}/${id}`;
          await phone.goto(origin(siteName) + url);
          const present = await phone.locator(must).count();
          await check(`${label}: the page holds what it is measured for (${must})`, async () => assert.ok(present > 0, `nothing matches ${must} on ${url}`));
          const m = await measure(phone);
          if (SHOTS) {
            mkdirSync(SHOTS, { recursive: true });
            await phone.screenshot({ path: path.join(SHOTS, `${engineName}-${siteName}-${id}-390.png`), fullPage: false });
          }
          if (NO_SCROLL[siteName].includes(id)) {
            await check(`${label} @390: the page does not scroll sideways`, async () =>
              assert.ok(m.scrollWidth <= m.clientWidth, `scrollWidth ${m.scrollWidth} > clientWidth ${m.clientWidth}`));
          }
          if (TABLE_PAGES.includes(id)) {
            for (const [page, width] of [[phone, 390], [desk, 1440]]) {
              await page.goto(origin(siteName) + url);
              const gaps = await tableGaps(page);
              console.log(`${label} @${width}: table gaps ${JSON.stringify(gaps)}`);
              await check(`${label} @${width}: the space before and after each table is what it is without the wrapper`, async () => {
                assert.ok(gaps.wrapped.length >= 1 && gaps.wrapped.every(g => g.before !== null && g.after !== null), 'each table sits between two blocks');
                assert.deepEqual(gaps.wrapped, gaps.unwrapped);
              });
            }
          }
          if (id === 'narrow-table') {
            for (const [page, width] of [[phone, 390], [desk, 1440]]) {
              await page.goto(origin(siteName) + url);
              await page.locator('.bl-body table img').evaluateAll(imgs => Promise.all(imgs.map(img => img.decode())));
              const sizes = () => page.locator('.bl-body table img').evaluateAll(imgs => imgs.map(img => Math.round(img.getBoundingClientRect().width * 100) / 100));
              const natural = await sizes();
              // A width attribute an author wrote (post markdown has no syntax for one, but a
              // theme's or a future source's markup may): one below the natural size, one above
              // the cap.
              await page.locator('.bl-body table img').evaluateAll(([small, large]) => { small.setAttribute('width', '50'); large.setAttribute('width', '400'); });
              const authored = await sizes();
              const regions = await page.locator('.bl-body .bl-table-scroll').evaluateAll(els => els.map(el =>
                [el.getAttribute('role'), el.getAttribute('tabindex'), el.getAttribute('aria-label'), el.getAttribute('aria-labelledby')]));
              console.log(`${label} @${width}: ${JSON.stringify({ natural, authored, regions })}`);
              await check(`${label} @${width}: table images are never enlarged; an authored width is kept up to 260px`, async () => {
                assert.deepEqual(natural, [100, 260]);
                assert.deepEqual(authored, [50, 260]);
              });
              await check(`${label} @${width}: a Markdown table without a caption has a nonempty accessible region name`, async () =>
                namedPostTable(page, engineName, 'A narrow table'));
              await check(`${label} @${width}: a captioned table's scroll region is named by its caption`, async () => {
                await page.evaluate((html) => document.querySelector('.bl-body').insertAdjacentHTML('beforeend', html), CAPTIONED_HTML);
                assert.equal(await page.getByRole('region', { name: 'Sizes', exact: true }).count(), 1);
                assert.equal(await page.getByRole('table', { name: 'Sizes', exact: true }).count(), 1);
              });
            }
          }
          if (id === 'section-table') {
            for (const [page, width] of [[phone, 390], [desk, 1440]]) {
              await page.goto(origin(siteName) + url);
              await check(`${label} @${width}: a Markdown table uses its nearest preceding body heading`, async () =>
                namedPostTable(page, engineName, 'Sizes available'));
            }
          }
          if (id === 'wide-table') {
            for (const [page, width] of [[phone, 390], [desk, 1440]]) {
              await page.goto(origin(siteName) + url);
              await page.locator('.bl-body table img').evaluateAll(imgs => Promise.all(imgs.map(img => img.decode())));
              const facts = await page.evaluate(() => {
                const table = document.querySelector('.bl-body table');
                const scroller = table.closest('.bl-table-scroll') || table;
                const de = document.documentElement;
                return {
                  page: [de.scrollWidth, de.clientWidth],
                  scroll: [scroller.scrollWidth, scroller.clientWidth],
                  display: getComputedStyle(table).display,
                  images: [...table.querySelectorAll('img')].map(img => [img.naturalWidth, img.getBoundingClientRect().width]),
                  wrap: getComputedStyle(document.querySelector('.bl-body')).overflowWrap,
                };
              });
              console.log(`${label} @${width}: ${JSON.stringify(facts)}`);
              await check(`${label} @${width}: a wide Markdown table has a nonempty accessible region name`, async () =>
                namedPostTable(page, engineName, 'A wide table'));
              await check(`${label} @${width}: only the table overflows`, async () => {
                assert.equal(facts.page[0], facts.page[1], 'the document must not scroll horizontally');
                assert.ok(facts.scroll[0] > facts.scroll[1], 'the table must have its own horizontal overflow');
              });
              await check(`${label} @${width}: table images keep their size up to 260px`, async () =>
                assert.deepEqual(facts.images, [[100, 100], [1000, 260]]));
              await check(`${label} @${width}: table semantics and URL wrapping remain`, async () => {
                assert.equal(facts.display, 'table');
                assert.equal(await page.getByRole('table').count(), 1);
                assert.equal(await page.getByRole('columnheader').count(), COLS.length);
                assert.ok(['break-word', 'anywhere'].includes(facts.wrap));
              });
              await check(`${label} @${width}: keyboard scrolls the table without moving the page`, async () => {
                const scroller = page.locator('.bl-table-scroll');
                assert.equal(await scroller.count(), 1);
                await scroller.focus();
                await page.keyboard.press('ArrowRight');
                await page.waitForFunction(() => document.querySelector('.bl-table-scroll').scrollLeft > 0);
                assert.equal(await page.evaluate(() => window.scrollX), 0);
                await scroller.evaluate(el => { el.scrollLeft = el.scrollWidth; });
                assert.ok(await scroller.evaluate(el => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1), 'the last column is reachable');
              });
              if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${engineName}-${siteName}-${id}-${width}.png`) });
            }
          }
          // 1440: the new rules change no width.
          await desk.goto(origin(siteName) + url);
          // Lazy images measure 0 wide until they have loaded; wait so both measures see them.
          await desk.locator('.bl-body img').evaluateAll(imgs => Promise.all(imgs.map(img => img.decode())));
          const withRules = await measure(desk);
          await desk.addStyleTag({ content: RULES_OFF });
          const without = await measure(desk);
          if (without.scrollWidth <= without.clientWidth) {
            await check(`${label} @1440: every measured width is what it is with the rules switched off`, async () => {
              assert.ok(Object.keys(withRules.boxes).length > 3, 'nothing was measured');
              assert.deepEqual(withRules, without);
            });
          } else {
            // The fixture is wider than a desktop column too (a 200-character address is about
            // 1650px of text). There the rules are the same repair as on a phone, so the widths are
            // meant to differ; the page must stop scrolling sideways.
            await check(`${label} @1440: a page that scrolled sideways without the rules scrolls no further with them`, async () => {
              assert.ok(DESK_OVERFLOW[siteName].includes(id), `${url} scrolls sideways at 1440 without the rules (${without.scrollWidth}) and is not a fixture meant to`);
              assert.ok(withRules.scrollWidth <= withRules.clientWidth, `scrollWidth ${withRules.scrollWidth} > clientWidth ${withRules.clientWidth}`);
            });
          }
        }
      }
    } finally { await browser.close(); }
  }
  await check('at least one engine launched', async () => assert.ok(launched > 0, `none of ${ENGINES.join(', ')} could be launched`));
} finally {
  for (const s of Object.values(servers)) await new Promise((resolve) => s.close(resolve));
}
console.log(`${passed} passed`);
