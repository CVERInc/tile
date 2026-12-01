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
// What is asserted at 390 wide, `document.documentElement.scrollWidth <= clientWidth`:
//   · a post whose body holds a 200-character URL (both sites);
//   · a post with only ordinary prose, the blog index and three archives (category, tag, month)
//     of the rail site — each is a grid whose sidebar child holds the long code line.
// At 1280 wide a page that fitted keeps its widths: every measured box is as wide with the new
// rules as with them switched back off. (The 200-character address and, beside a sidebar, the table
// are wider than a desktop column too; those pages are named, and only they may differ.)
//
// What is NOT asserted: whether the page still scrolls sideways on the post with a wide table.
// How a wide table looks on a phone is a design question this does not answer. The run asserts
// only the part that is not: the article column itself is no wider than the viewport (so the
// post's prose wraps), and it PRINTS what the table does, for whoever rules on it.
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
// Eight columns of words that cannot break: wider than a phone whatever the column widths.
const COLS = ['Specification', 'Manufacturer', 'Displacement', 'Transmission', 'Acceleration', 'Consumption', 'Measurements', 'Availability'];
const TABLE = [`| ${COLS.join(' | ')} |`, `| ${COLS.map(() => '---').join(' | ')} |`,
  ...[1, 2, 3].map((r) => `| ${COLS.map((c) => `${c}${r}`).join(' | ')} |`)].join('\n');
const PROSE = 'An ordinary paragraph of several words, which wraps wherever the column ends and so says how wide that column is.';
const post = (title, date, cat, tags, body) =>
  `---\ntitle: ${title}\ndate: ${date}\ncategories: [${cat}]\ntags: [${tags}]\n---\n${body}\n`;
const POSTS = {
  'posts/long-url.md': post('A long address', '2026-03-20', 'garden', 'spring', `${PROSE}\n\nSee ${LONG_URL} for the rest.\n\n${PROSE}`),
  'posts/wide-table.md': post('A wide table', '2026-03-12', 'garden', 'spring', `${PROSE}\n\n${TABLE}\n\n${PROSE}`),
  'posts/plain.md': post('Plain prose', '2026-03-03', 'garden', 'spring', `${PROSE}\n\n${PROSE}`),
};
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
    files: { '_site.md': site([...RAIL_BLOCK, `theme: ${THEME_NAME}`, ...ROUTES, 'blog-sidebar: true', 'blog-post-sidebar: right']), 'home.md': HOME, ...POSTS },
  },
  bare: { theme: '', files: { '_site.md': site(ROUTES), 'home.md': HOME, ...POSTS } },
};
// The rules under test, switched back off: what the same page measures without them. An unlayered
// sheet, so it outranks the renderer's own whatever layer that sits in.
const RULES_OFF = '.bl-body { overflow-wrap: normal; } .bl-post-layout > *, .bl-index[data-sidebar] > * { min-width: auto; }';

// page → what it must hold for the measurement to mean anything.
const PAGES = {
  rail: {
    'long-url': ['/devlog/long-url/', '.bl-post-layout .bl-body'],
    'wide-table': ['/devlog/wide-table/', '.bl-post-layout .bl-body table'],
    plain: ['/devlog/plain/', '.bl-post-layout .bl-sidebar pre'],
    index: ['/devlog/', '.bl-index[data-sidebar] .bl-sidebar pre'],
    category: ['/category/garden/', '.bl-index[data-sidebar] .bl-sidebar pre'],
    tag: ['/tag/spring/', '.bl-index[data-sidebar] .bl-sidebar pre'],
    month: ['/2026/03/', '.bl-index[data-sidebar] .bl-sidebar pre'],
  },
  bare: {
    'long-url': ['/devlog/long-url/', '.bl-body'],
    'wide-table': ['/devlog/wide-table/', '.bl-body table'],
    index: ['/devlog/', '.bl-index'],
    category: ['/category/garden/', '.bl-index'],
  },
};
const NO_SCROLL = { rail: ['long-url', 'plain', 'index', 'category', 'tag', 'month'], bare: ['long-url', 'index', 'category'] };
// The only pages allowed to scroll sideways at 1280 with the rules off: the ones whose fixture is
// wider than a desktop column as well. Every other page must not, and must keep every width.
const DESK_OVERFLOW = { rail: ['long-url', 'wide-table'], bare: ['long-url'] };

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
  const args = [path.join(ENGINE, 'packages/build/cli.mjs'), irDir, path.join(work, name, 'out'), '--site-url', `https://${HOST}`, '--engine', ENGINE];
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
      const desk = await browser.newPage({ viewport: { width: 1280, height: 800 } });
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
          if (id === 'wide-table') {
            // In scope: the column the post sits in is not widened by the table, so its prose wraps.
            await check(`${label} @390: the article column is no wider than the viewport`, async () =>
              assert.ok(m.article <= m.clientWidth, `article ${m.article}px wide in a ${m.clientWidth}px viewport`));
            // Not in scope, printed for the ruling: does the table itself still push the page?
            console.log(`· ${label} @390 (reported, not asserted): table ${m.table.width}px wide, right edge at ${m.table.right}px; ` +
              `page scrollWidth ${m.scrollWidth} / clientWidth ${m.clientWidth} → ${m.scrollWidth > m.clientWidth ? 'the page still scrolls sideways' : 'no sideways scroll'}`);
          }
          // 1280: the new rules change no width.
          await desk.goto(origin(siteName) + url);
          const withRules = await measure(desk);
          await desk.addStyleTag({ content: RULES_OFF });
          const without = await measure(desk);
          if (without.scrollWidth <= without.clientWidth) {
            await check(`${label} @1280: every measured width is what it is with the rules switched off`, async () => {
              assert.ok(Object.keys(withRules.boxes).length > 3, 'nothing was measured');
              assert.deepEqual(withRules, without);
            });
          } else {
            // The fixture is wider than a desktop column too (a 200-character address is about
            // 1650px of text). There the rules are the same repair as on a phone, so the widths are
            // meant to differ; what is asserted is that the page stopped scrolling sideways, or
            // for the table (not in scope) that it scrolls no further than it did.
            await check(`${label} @1280: a page that scrolled sideways without the rules scrolls no further with them`, async () => {
              assert.ok(DESK_OVERFLOW[siteName].includes(id), `${url} scrolls sideways at 1280 without the rules (${without.scrollWidth}) and is not a fixture meant to`);
              if (id === 'wide-table') assert.ok(withRules.scrollWidth <= without.scrollWidth, `scrollWidth ${withRules.scrollWidth} > ${without.scrollWidth}`);
              else assert.ok(withRules.scrollWidth <= withRules.clientWidth, `scrollWidth ${withRules.scrollWidth} > clientWidth ${withRules.clientWidth}`);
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
