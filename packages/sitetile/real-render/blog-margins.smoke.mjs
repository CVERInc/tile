#!/usr/bin/env node
// On the standard look the blog's pages have the side margins of the site's other pages, and a site
// with its own look keeps every box — measured in a real browser.
//
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.js \
//     node packages/sitetile/real-render/blog-margins.smoke.mjs [--engine chromium|webkit] [--shots <dir>]
//
// 🩸 The section layouts carry a width, centring and side padding; the blog's own containers
// (`.bl-index`, `.bl-post-layout`, `.bl-post`) had none. On a site without a theme the list, the
// archives, /search and every post started at x=0, against the edge of the window.
//
// Seven sites are built through the normal build path (packages/build/cli.mjs, IR in, HTML out):
//
//   plain    no theme. List, post, search, category, tag, month and label pages.
//   rail     no theme, a sidebar on the list, the archives and the posts.
//   home     no theme, the blog mounted at the root: the list is the home page.
//   shell    no theme, `layout: sidebar`: every page beside the site's own navigation column.
//   tokens   a compiled theme that only sets tokens (another page width, another text size).
//   adjust   a compiled theme with a little CSS on top of the base styles, and a site-wide embed
//            with a stylesheet. Not marked as a custom theme, so the rule under test is live here.
//   custom   a hand-written theme that lays the blog out itself (marked as a custom theme).
//
// At 390 and 1440 px, on plain / rail / home / shell / tokens: the leftmost text of the page starts
// where the text of the site's own prose page starts, no text runs past that column's right edge,
// and the page does not scroll sideways. As a control the rule is then taken out of the page's
// stylesheet, and the text must move to the edge of the area it is in: a page that would pass
// without the rule proves nothing.
// On adjust and custom: every box of the page is the same with the rule and without it.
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
import { compileThemeCss } from '../../build/theme/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.resolve(HERE, '../../..');
const ASTRO = path.join(ENGINE, 'packages/sitetile/astro');
const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const ENGINES = opt('--engine') ? [opt('--engine')] : ['chromium', 'webkit'];
const SHOTS = opt('--shots') ? path.resolve(opt('--shots')) : '';
const WIDTHS = [[390, 844], [1440, 900]];

if (!existsSync(path.join(ASTRO, 'node_modules/astro'))) {
  console.log('SKIPPED blog-margins smoke — run npm ci --prefix packages/sitetile/astro');
  process.exit(0);
}

// ── fixtures ────────────────────────────────────────────────────────────────────────────────────
// Long enough to fill the column at both widths, so the right edge is measured too.
const PROSE = 'An ordinary paragraph of plain words that runs on for long enough to wrap at both widths, and so shows where the column it sits in begins and where that column ends on a phone and on a desk.';
const post = (title, date) => `---\ntitle: ${title}\ndate: ${date}\ncategories: [garden]\ntags: [spring]\n---\n${PROSE}\n\n## A heading\n\n${PROSE}\n`;
const POSTS = {
  'posts/first.md': post('The first post', '2026-03-20'),
  'posts/second.md': post('The second post', '2026-03-12'),
  'posts/third.md': post('The third post', '2026-03-03'),
};
const HOME = `---\nsitetile-page: home\ntitle: Home\n---\n\n## Welcome\n%% sitetile: prose %%\n\n${PROSE}\n`;
const ABOUT = `---\nsitetile-page: about\ntitle: About\n---\n\n## About\n%% sitetile: prose %%\n\n${PROSE}\n`;
const BLOG = ['packages: blog', 'blog-title: Field Notes', `blog-tagline: ${PROSE}`, 'blog-category-routes: true', 'blog-tag-routes: true', 'blog-date-routes: true', 'blog-label-routes: true', 'blog-search: true', 'blog-post-cta: Read about us=/about'];
const RAIL = ['blog-sidebar: true', 'blog-post-sidebar: right'];
const site = (lines, theme) => `---\nbrand: Margin Test\nlang: en\n${[...lines, ...(theme ? [`theme: ${theme}`] : [])].join('\n')}\n---\n`;
const files = (lines, theme) => ({ '_site.md': site(lines, theme), 'home.md': HOME, 'about.md': ABOUT, ...POSTS });

// What an owner may add on top of the base styles without marking the theme as their own. No
// specificity at all, so what makes these win is the order of the layers and nothing else.
const ADJUST_CSS = ':where(.bl-index) { max-width: 50rem; margin: 0 1rem; padding: 0 0.5rem; }\n:where(.bl-post-layout) { max-width: none; margin: 0; padding: 0 7px; }';
const ADJUST_EMBED = 'embed: <style>:where(.bl-post) { max-width: 40rem; margin: 0 3px; padding: 0 5px; }</style>';
// A theme written by hand: its own page column, and columns for the sidebar.
const CUSTOM_CSS = `:root { --gd-maxw: 50rem; }
.rf-main { width: 100%; max-width: 1100px; margin: 0 auto; padding: 0 20px; }
.bl-post-layout, .bl-index[data-sidebar] { display: grid; grid-template-columns: 1fr; gap: 2rem; }
@media (min-width: 900px) { .bl-post-layout, .bl-index[data-sidebar] { grid-template-columns: 1fr 280px; } }
`;
const SITES = {
  plain: { files: files(BLOG) },
  rail: { files: files([...BLOG, ...RAIL]) },
  home: { files: files([...BLOG, 'blog-path: /']) },
  shell: { files: files([...BLOG, 'layout: sidebar', 'sidebar-nav: Site: About=/about ; Notes=/devlog']) },
  tokens: { theme: compileThemeCss({ name: 'margintokens', 'gd-maxw': '56rem', 'gd-font-size': '19px' }), files: files([...BLOG, ...RAIL], 'margintokens') },
  adjust: { theme: compileThemeCss({ name: 'marginadjust' }, ADJUST_CSS), files: files([...BLOG, 'blog-sidebar: true', ADJUST_EMBED], 'marginadjust') },
  custom: { theme: CUSTOM_CSS, files: files([...BLOG, ...RAIL], 'margincustom') },
};

// page → [address, what it must hold for the measurement to mean anything]
const LISTS = {
  list: ['/devlog/', '.bl-index .bl-head h1'],
  category: ['/category/garden/', '.bl-index .bl-head h1'],
  tag: ['/tag/spring/', '.bl-index .bl-head h1'],
  month: ['/2026/03/', '.bl-index .bl-head h1'],
  label: ['/search/label/spring/', '.bl-index .bl-head h1'],
};
const SEARCH = { search: ['/search/', '.bl-index.bl-search .bl-search-form'] };
const POST = { post: ['/devlog/second/', '.rf-main .bl-post .bl-body p'] };
const RAIL_LISTS = Object.fromEntries(Object.entries(LISTS).map(([k, [url]]) => [k, [url, '.bl-index[data-sidebar] > .bl-sidebar']]));
const RAIL_POST = { post: ['/devlog/second/', '.bl-post-layout > .bl-post + .bl-sidebar'] };
const PAGES = {
  plain: { ...LISTS, ...SEARCH, ...POST },
  rail: { ...RAIL_LISTS, ...RAIL_POST },
  home: { list: ['/', '.bl-index .bl-list'], post: ['/second/', '.rf-main .bl-post .bl-body p'] },
  shell: { list: ['/devlog/', '.st-sidebar-main > .bl-index'], post: ['/devlog/second/', '.st-sidebar-main > .bl-post'], search: ['/search/', '.st-sidebar-main > .bl-index'] },
  tokens: { list: RAIL_LISTS.list, post: RAIL_POST.post, ...SEARCH },
  adjust: { list: RAIL_LISTS.list, ...SEARCH, ...POST },
  custom: { list: RAIL_LISTS.list, month: RAIL_LISTS.month, ...SEARCH, ...RAIL_POST },
};
const OWN_LOOK = { adjust: false, custom: true }; // site → is it marked as a custom theme

let passed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`ok ${name}`); }
  catch (e) { process.exitCode = 1; console.error(`FAIL ${name}: ${e.message}`); }
}

// ── build ───────────────────────────────────────────────────────────────────────────────────────
const work = mkdtempSync(path.join(tmpdir(), 'tile-blog-margins-'));
const dist = {};
for (const [name, def] of Object.entries(SITES)) {
  const irDir = path.join(work, name, 'ir');
  for (const [rel, body] of Object.entries(def.files)) {
    mkdirSync(path.dirname(path.join(irDir, rel)), { recursive: true });
    writeFileSync(path.join(irDir, rel), body);
  }
  const args = [path.join(ENGINE, 'packages/build/cli.mjs'), irDir, path.join(work, name, 'out'), '--site-url', 'https://example.com', '--engine', ENGINE];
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
// Where the text of the main area starts and ends, and the content box of each container that may
// carry the side padding. `area` is the box the page column sits in: the main area, or the column
// beside the site's navigation.
const edges = (page) => page.evaluate(() => {
  const px = (n) => Math.round(n * 100) / 100;
  const area = document.querySelector('.st-sidebar-main') || document.querySelector('.rf-main');
  const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
  let left = Infinity; let right = -Infinity;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.trim() || !n.parentElement.checkVisibility()) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width < 1) continue;
      left = Math.min(left, r.left); right = Math.max(right, r.right);
    }
  }
  const columns = {};
  for (const el of area.querySelectorAll('.st-prose, .st-cta, .bl-index, .bl-post-layout, .bl-post')) {
    const s = getComputedStyle(el); const r = el.getBoundingClientRect();
    columns[el.classList[el.classList.length - 1]] = [px(r.left + parseFloat(s.paddingLeft)), px(r.right - parseFloat(s.paddingRight))];
  }
  const de = document.documentElement;
  return { left: px(left), right: px(right), area: px(area.getBoundingClientRect().left), columns, scrollWidth: de.scrollWidth, clientWidth: de.clientWidth };
});
// Every box of the page, in document order.
const boxes = (page) => page.evaluate(() => [...document.body.querySelectorAll('*')].map((el) => {
  const r = el.getBoundingClientRect();
  return `${el.tagName.toLowerCase()}.${el.classList[0] || ''} ${[r.x, r.y, r.width, r.height].map((n) => Math.round(n * 100) / 100).join(' ')}`;
}));
// Take the rule under test out of the page's own stylesheet; how many rules went.
const dropRule = (page) => page.evaluate(() => {
  let dropped = 0;
  const walk = (owner) => {
    for (let i = owner.cssRules.length - 1; i >= 0; i--) {
      const rule = owner.cssRules[i];
      if (rule.selectorText?.includes('data-theme-custom') && /\.bl-post-layout\b/.test(rule.selectorText) && rule.style.maxWidth) { owner.deleteRule(i); dropped++; }
      else if (rule.cssRules && !rule.selectorText) walk(rule);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet);
  return dropped;
});

const near = (a, b) => Math.abs(a - b) <= 0.5;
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
      for (const [width, height] of WIDTHS) {
        const page = await browser.newPage({ viewport: { width, height } });
        const shot = async (name) => {
          if (!SHOTS) return;
          mkdirSync(SHOTS, { recursive: true });
          await page.screenshot({ path: path.join(SHOTS, `${engineName}-${name}-${width}.png`), fullPage: true });
        };
        for (const [siteName, pages] of Object.entries(PAGES)) {
          const ownLook = siteName in OWN_LOOK;
          await page.goto(`${origin(siteName)}/about/`);
          const prose = await edges(page);
          const column = prose.columns['st-prose'];
          await shot(`${siteName}-about`);
          if (!ownLook) {
            await check(`${engineName} ${siteName} @${width}: the prose page is inset, so there is an edge to line up with`, async () => {
              assert.ok(prose.left - prose.area >= 16, `text at ${prose.left}, area at ${prose.area}`);
              assert.ok(near(prose.left, column[0]), `text at ${prose.left}, column at ${column[0]}`);
            });
          }
          for (const [id, [url, must]] of Object.entries(pages)) {
            const label = `${engineName} ${siteName}/${id} @${width}`;
            await page.goto(origin(siteName) + url);
            const present = await page.locator(must).count();
            const marked = await page.locator('body[data-theme-custom]').count();
            const withRule = { edges: await edges(page), boxes: await boxes(page) };
            await shot(`${siteName}-${id}`);
            const dropped = await dropRule(page);
            const without = { edges: await edges(page), boxes: await boxes(page) };
            await shot(`${siteName}-${id}-without`);
            console.log(`${label}: prose ${prose.left}..${column[1]}, text ${withRule.edges.left}..${withRule.edges.right}, without the rule ${without.edges.left}..${without.edges.right}`);
            await check(`${label}: the page holds what it is measured for (${must}) and the stylesheet has the rule once`, async () => {
              assert.ok(present > 0, `nothing matches ${must} on ${url}`);
              assert.equal(marked > 0, siteName === 'custom', 'marked as a custom theme');
              assert.equal(dropped, 1);
            });
            if (ownLook) {
              await check(`${label}: every box is the same with the rule and without it`, async () => {
                assert.ok(withRule.boxes.length > 20, 'nothing was measured');
                assert.deepEqual(withRule.boxes, without.boxes);
              });
              continue;
            }
            const m = withRule.edges;
            await check(`${label}: the text starts where a prose page's text starts`, async () =>
              assert.ok(near(m.left, prose.left), `text at ${m.left}, prose at ${prose.left}`));
            await check(`${label}: the column is the prose column, inset once`, async () => {
              for (const [cls, [l, r]] of Object.entries(m.columns)) assert.ok(near(l, column[0]) && near(r, column[1]), `.${cls} holds ${l}..${r}, prose ${column.join('..')}`);
              assert.ok(m.right <= column[1] + 0.5, `text ends at ${m.right}, the column at ${column[1]}`);
            });
            await check(`${label}: the page does not scroll sideways`, async () =>
              assert.ok(m.scrollWidth <= m.clientWidth, `scrollWidth ${m.scrollWidth} > clientWidth ${m.clientWidth}`));
            await check(`${label}: CONTROL without the rule the text is against the edge`, async () =>
              assert.ok(near(without.edges.left, without.edges.area), `text at ${without.edges.left}, area at ${without.edges.area}`));
          }
        }
        await page.close();
      }
    } finally { await browser.close(); }
  }
  await check('at least one engine launched', async () => assert.ok(launched > 0, `none of ${ENGINES.join(', ')} could be launched`));
} finally {
  for (const s of Object.values(servers)) await new Promise((resolve) => s.close(resolve));
}
console.log(`${passed} passed`);
